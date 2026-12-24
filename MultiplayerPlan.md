# Wildlands — Multiplayer Plan

Friends make a room, join with a code or link, spawn together in the same world, and play
one of three modes: **co-op** (survive the zombies together), **PvP** (fight each other, zombies
still about) or **last one standing** (no friendly fire: who survives longest).

---

## 1. Decisions (defaults; change any of them here)

| Question | Decision | Why |
|---|---|---|
| Players per room | **2–4** | Physics, zombies and bandwidth all scale with it; 4 is plenty with friends. |
| Server | **A small WebSocket relay** (Node + `ws`) in `server/`, hosted on Render, Fly.io or Railway | The game itself stays static on Vercel, which can't hold open connections. The relay only passes messages around, so it's ~200 lines and runs on a free tier. |
| Who runs the world | **The host's browser** (whoever made the room) | Zombies, the boss, pickups, time of day and weather are simulated once, on the host, and sent to the others. No game logic on the server. |
| Who runs each car | **Its own player** | Every player drives their own Rapier car locally, so driving feels exactly like single-player (no input lag). They send their position ~20×/s. |
| Cheating | **Not prevented** | You play with friends. Hits are decided by the shooter. (A real server could take over later: the rules are already pure and seeded.) |
| Saving | **No save in multiplayer** | Coins earned in a room go into the garage bank when you leave, die or the match ends. |
| Rival AI survivors | **Off in multiplayer at first** | Your friends are the rivals. Back on later, run by the host like the zombies. |
| Host leaves | **A friend takes over as host** (done 2026-12-10) | The world carries on; the room closes only when the last player goes. |

---

## 2. How it fits the current code

Already in our favour:
- **Same seed = same world.** Terrain, trees, houses, tunnels and pickup spots are generated from
  the seed, so only the seed has to be sent; the world itself never goes over the network.
- **WORLD vs RENDER coordinates.** Each client has its own floating origin. The network always uses
  WORLD coordinates (`origin.toWorldX/Z`), so this just works.
- **Events** (`GameEvents`) already carry everything that more than one system cares about.
- **Pure rules** (`Survival.ts`, `RunStats.ts`, `Difficulty.ts`) and seeded spawns.

What has to change:
- **`ZombieManager` assumes ONE truck** (`ctx.car`). It needs a list of players: spawn around all
  of them, despawn only when far from everyone, chase the nearest, hit-test against each car.
  This is the biggest refactor.
- **`Game.ts`** (1600 lines) mixes local player and world. Split out `LocalPlayer` (car, input,
  stats, weapons, HUD) from `World` systems, so it can also hold `RemotePlayer`s.
- **Pickups:** taking one must be agreed by the host (two players driving over the same can).

---

## 3. Architecture

```
            ┌───────────── relay server (server/) ─────────────┐
            │  rooms: code → players, host; forwards messages  │
            └───────▲───────────────▲───────────────▲──────────┘
                    │ WebSocket     │               │
               Host browser     Guest browser   Guest browser
               ─────────────    ─────────────   ─────────────
               own car          own car         own car
               zombies, boss    (shown from     (shown from
               pickups, time    host snapshots) host snapshots)
               weather
```

### New code
| File | What |
|---|---|
| `server/relay.ts` | Rooms (4-letter code), join/leave, host flag, forwards messages; drops empty rooms. |
| `src/net/NetClient.ts` | Connects, reconnects, sends/receives typed messages. |
| `src/net/Protocol.ts` | Every message type (shared with the server). |
| `src/net/Room.ts` | Lobby state: players, names, colours, chosen vehicle, mode, ready. |
| `src/net/RemotePlayer.ts` | A friend's car: kinematic body + model, interpolated ~100 ms behind, name tag. |
| `src/net/HostSync.ts` / `GuestSync.ts` | Host: sends world snapshots. Guest: applies them. |
| `src/ui/Lobby.ts` | Create room / join with code, player list, mode, Start. |
| `src/gameplay/Match.ts` | Mode rules, scores, win/lose, results screen. |

### Messages (all WORLD coordinates)
| Message | From → to | Rate |
|---|---|---|
| `car` position, rotation, speed, wheel spin, health | each player → all | 20/s |
| `zombies` snapshot: id, type, x, z, yaw, clip, hp | host → guests | 10/s, only within ~150 m of someone |
| `shot` / `grenade` / `hitZombie` | guest → host | on event |
| `kill`, `explosion`, `slam`, `pickupTaken`, `drop` | host → all | on event |
| `hitPlayer` (damage, who) | shooter → victim | on event |
| `time` (hour, weather, boss queue) | host → guests | 1/s |
| `chat`/`emote` (optional) | anyone | on event |

Zombies on guests are drawn from snapshots with the same instanced renderer, interpolated, playing
the clip the host says. Effects (blood, sounds) run locally from the events.

---

## 4. Game modes

### Modes as built (2026-12-10): PvP and Last one standing merged into **Battle**
| | Co-op | Battle |
|---|---|---|
| Friendly fire | Off | On: bullets, grenades, rockets, ramming |
| Wrecked / out of fuel | Car wrecked: on foot. Killed: back on foot after 5 s, away from the horde, 12 s unnoticed | **Out**: watch the others (◀ ▶ to switch) |
| Ends | Never. Any player can **Save this world** (pause menu) and later **Continue co-op world** from the lobby: their truck where it was. The save remembers its room: Continue rejoins that room if friends are still playing it (the live world), else reopens it **under the same code** (if free) so friends use the code they know | When one player is left: "You win" (+100 coins), results for everyone, room back to the lobby |
| Host leaves | A friend takes over (immediately, or 8 s after the host drops) and runs the world | Same; leaving counts as being out |
| Joining | Any time | Not while a battle is on; needs 2+ players to start |

Pickups are 2× as plentiful in any match (`GameplayConfig.multiplayer.items`).

### Original plan (kept for reference)

| Mode | Friendly fire | Ends when | Winner |
|---|---|---|---|
| **Co-op survival** | Off | Everyone is wrecked or out of fuel | Team score: nights survived, kills |
| **PvP** | On (bullets, grenades, ramming) | Time limit or kill target | Most player kills |
| **Last one standing** | Off | One player left | The survivor |

- **Wrecked in co-op:** spectate a friend for 30 s, then respawn next to them with half health
  (the team loses only when everyone is down at once).
- **PvP kill:** victim respawns at a random spot ~300 m away; killer gets coins.
- **Spawning:** everyone at the same place, cars side by side, facing the same way.

---

## 5. Milestones

Each one is playable and tested before the next.

**Status (2026-12-10): MP0–MP3 done; modes reworked into Co-op and Battle (see "Modes as built" below).** Friends create/join a room, start together, see
each other drive, and fight one shared horde: the host runs the zombies (and the boss) for everyone,
guests draw them from snapshots, guests' shots and grenades go to the host, kills are credited to
whoever made them, and drops and taken pickups are the same for everyone (tested end to end).
Nobody's wreck ends the match any more (the host's included): you respawn and the world goes on.
In PvP, players shoot, blast and ram each other, with a kill feed (tested end to end).

How to play it locally:
```bash
npm run relay        # the relay, ws://<this machine>:8787
npm run dev -- --host  # the game; open it on both devices (same Wi-Fi)
```
Production: deploy `server/` (any Node 24 host; `node server/relay.ts`, `PORT` from the host) and
build the game with `VITE_RELAY_URL=wss://your-relay…`. `?relay=wss://…` in the address overrides
it for testing. Optional `ALLOWED_ORIGINS=https://your-game.vercel.app` locks the relay to your site.

Deviations from the plan so far:
- `Game` was not split into `LocalPlayer` yet: multiplayer lives in `net/NetPlay.ts`, which `Game`
  calls through `startNet()` / `stopNet()`. The split is needed for MP2 (zombies chasing several cars).
- `Room.ts` became `net/NetSession.ts` (lobby state + the reconnect token kept in sessionStorage,
  which is also what makes "reload into the match world" and reconnect-after-a-drop work).
- Pausing doesn't stop the match for others; your car just stands still. The host keeps running
  the horde while paused or wrecked.
- MP2 needed no `LocalPlayer` split after all: `ZombieManager` takes the friends' cars as extra
  targets (`ctx.others`) and reports what happened to each (`report.others`).
- Known limits of MP2: a guest running zombies down is judged on the host, with the guest's car
  ~0.1–0.2 s old, so now and then a zombie seems to pass under a guest's truck before it dies.
  Pickups are first-come on each screen, so two players grabbing the same can in the same instant
  can both get it. If the host's tab is hidden (a background tab), the browser stops it and the
  horde freezes for everyone.

### MP0: Rooms and lobby
Relay server; NetClient; Lobby screen (Create room → code + invite link `?room=ABCD`, Join with
code, player list, Ready, host picks mode, Start). Start sends seed + difficulty + mode; everyone
reloads into the same world.
**Done when:** two browsers on different networks join the same room and start together.

### MP1: See each other
Split `LocalPlayer` out of `Game`. Send own car 20/s; show friends' cars (their chosen vehicle,
coloured, name tag) with interpolation; kinematic bodies so you can bump each other. Host syncs
time of day and weather.
**Done when:** two players drive around together smoothly with ~150 ms ping.

### MP2: A shared horde
`ZombieManager` handles several players. Host runs it and sends snapshots; guests draw them.
Guests' shots and grenades go to the host as requests; kills, blood and drops come back as events.
Host decides pickups. The boss is shared.
**Done when:** both players fight the same zombies and see the same kills, pickups and boss.

### Respawning (done 2026-12-10, pulled forward from MP4)
In a match a wreck (or running dry) never ends the run and never resets the world. Before, it went
through single-player Game Over → `restart()`, which put the host's clock (everyone's clock) back to
the start time, reset the weather and the horde's growth, and sent the player to the start line.
Now (`gameplay/revive/Respawn.ts`, `Game.wreck` / `respawn`), co-op, as changed 2026-12-18:
- zombies wreck the **car first**; only then do they hurt the driver. A wrecked car stays where it is.
- killed: state `wrecked` until you pay coins to come back (since 2026-12-20, see `RevivePlan.md`;
  before, it was free after 5 s), then back **on foot, without a car**, 70–160 m away
  where no zombie is within 55 m (if there is such a spot), on the side of the nearest living friend.
- for 12 s zombies don't notice you (`safe` in `FootState` tells the host) and nothing hurts you.
- an empty tank no longer counts as a wreck in co-op: get out and walk to a can.
- coins, kills, weapons and run time are kept. Battles are unchanged (one life; a wrecked car is out).
- a friend's car that ends up inside ours isn't solid until they're clear (`net/FriendBody.ts`):
  with some lag the two used to throw each other into the air.
- the clock and weather keep running while you're paused or wrecked (they used to freeze the
  host's clock for everyone); "Restart run" is hidden in a match (it reset the world too).
- every wreck goes in the kill feed for everyone.

### Sharing cars (done 2026-12-18, co-op only)
- **Passenger:** E at a friend's standing car with them at the wheel. One seat. `ride` in `FootState` says
  whose car; a passenger is `safe` to zombies (they go for the car) and the driver's client passes on
  what hurts the driver (`cabin`). They aim and shoot their own guns (M4, pistol, grenades) all round, but leave pickups to the driver.
- **Driving a friend's car:** E at the car they've left. Each client simulates exactly one car, so the two
  players **trade**: `ask` carries mine, `give` answers with theirs (or null: occupied, wrecked, too late).
  The `car` message says which vehicle it is (`v`) and counts trades (`n`), so nobody sees one slide to the other.
- The driver gets out: the passenger takes the wheel. The car is wrecked or the driver dies: they're put out.

### MP3: Fighting each other (done 2026-12-10)
Aim at a player's car (auto-aim includes them in PvP); `hitPlayer` damage; ramming damage between
cars; explosions hurt everyone nearby; kill feed.
**Done when:** a PvP fight works both ways, with damage and kills agreed on both screens.

As built (`gameplay/battle/Pvp.ts`, PvP mode only; friendly fire stays off in the other modes):
- Messages `hit` (attacker → victim: damage, weapon, attacker position) and `down` (→ everyone).
  The attacker decides a hit; the victim refuses it only outside PvP, while paused / wrecked or shielded.
- Auto-aim covers other players all round (like rivals), nearest target wins, needs a clear line.
  A rifle round is 2.5% health (× the weapon's damage); grenades and rockets up to 45% at the centre.
- Ramming: checked every physics step against the speed going in; whichever car did more of the
  closing reports it (both screens run the same rule): 2.5% per m/s over 6 m/s, at most 40%.
- Kill credit: the last player to hurt you within 10 s gets the kill (+50 coins, counted as a
  player kill in `stats.rivals`), even if zombies finished you off.
- Kill feed (HUD, top right): "Ann wrecked Bob · Rifle", "Bob ran out of fuel".

### MP4: Modes, scores and results
`Match.ts`: the three modes, scoreboard (Tab), spectate/respawn, results screen, coins banked.

### MP5: Polish
Reconnect after a drop, host leaving handled gracefully, ping display, mobile layout of the lobby,
quick emotes, rivals back (host-run), bandwidth trimming.

---

## 6. Risks

| Risk | Plan |
|---|---|
| Host's machine runs everyone's zombies and physics | Zombie count already scales by difficulty; cap at 90; only send ones near a player. |
| Bumping into a friend's car feels spongy (it's a kinematic copy) | Ramming uses the relative speed both clients see; tune in MP3. |
| Two players far apart load two separate worlds of terrain | Each client only builds terrain round itself (as now); the host only simulates zombies near players. |
| `Game.ts` refactor breaks single-player | Single-player = a room of one with no network; keep all existing tests green at every step. |
| Free server tier sleeps when idle | First connection takes a few seconds; show "Connecting…". |

---

## 7. Decided (2026-12-10)

1. Max players: **4**.
2. Relay hosting: **Render** (free web service, see `render.yaml`).
3. Coins earned in multiplayer **go into the garage bank** (banked when you leave, die or the match ends).
4. Player names: typed in the lobby (kept in Settings as `playerName`).
