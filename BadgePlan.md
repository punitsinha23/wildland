# Wildlands — Badge, XP and Rank Plan

Every run should move the player forward: **play + badges → XP → level → rank**. This extends the small badge system already in the game (`config/Badges.ts`, the HUD popup, the "Your Best" screen).

Status: **step 1 built** (2026-12-19, see §7): rules and saving. Headshots, roadkills, blasts, distance from spawn, found cars and battle wins are not counted until step 2. All numbers are starting values, to be tuned after playtesting.

**Art: 34 of the 35 badges have a picture** (`giant-slayer` has none yet and shows as a plain plate). 5 are painted; 29 are drawn by `scripts/build-badges.py` from the painted frames and can be replaced by painted ones any time (§5).

---

## 1. Rules

1. **XP, levels, ranks and badges never go down.** Dying keeps all of them, even in a run that was never saved. Unsaved coins are still lost, as now.
2. **Each badge is earned once** and kept forever.
3. **"One run"** badges start again with every new run. **"Career"** badges add up across all runs.
4. **The same XP can't be earned twice** by reloading a save.
5. **Rewards are coins only,** no stat boosts, so difficulty stays balanced.

## 2. XP

| Action | XP |
|---|---|
| Zombie kill | 10 |
| Headshot kill | +10 (20 in all) |
| Rival killed | 100 |
| Night survived, paid at dawn | 250 for the first, +100 for each one after (250, 350, 450 …) |
| Each km driven | 20 |
| Multiplayer battle won | 500 |
| Badge earned | 200 / 500 / 1,000 / 2,000 (see §4) |

Difficulty multiplies everything except badge XP: Easy ×0.75, Medium ×1, Hard ×1.25, Impossible ×1.5.

Example, Medium: 150 kills, 30 of them headshots, 2 rivals, 1 night and 10 km = **2,450 XP**, plus any badges.

## 3. Levels and ranks

50 levels. Level 2 costs 500 XP and each level after that costs 100 more than the last. Total XP to reach level `L` is `400(L − 1) + 50L(L − 1)`.

| Rank | Level | Total XP | Coins on reaching it |
|---|---|---|---|
| Stray | 1 | 0 | – |
| Scavenger | 5 | 2,600 | 100 |
| Survivor | 10 | 8,100 | 200 |
| Road Warrior | 15 | 16,100 | 300 |
| Hunter | 20 | 26,600 | 400 |
| Reaper | 30 | 55,100 | 500 |
| Warlord | 40 | 93,600 | 750 |
| Wasteland Legend | 50 | 142,100 | 1,000 |

All badges together are worth 27,600 XP, so Wasteland Legend takes about 47 runs like the example above.

## 4. The 35 badges

✅ = painted picture, 🔧 = drawn by the script for now. The id is also the file name.

### Slayer (8)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `kills-100` | 100 zombies in one run | 200 | ✅ |
| `kills-200` | 200 zombies in one run | 200 | ✅ |
| `kills-500` | 500 zombies in one run | 500 | ✅ |
| `kills-1000` | 1,000 zombies in one run | 1,000 | ✅ |
| `career-kills-1000` | 1,000 zombies, career | 500 | 🔧 |
| `career-kills-5000` | 5,000 zombies, career | 1,000 | 🔧 |
| `career-kills-10000` | 10,000 zombies, career | 2,000 | 🔧 |
| `giant-slayer` | Kill the boss (the Brute) | 500 | none yet |

### Marksman (5)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `headshots-25` | 25 headshots in one run | 200 | 🔧 |
| `headshots-50` | 50 headshots in one run | 500 | 🔧 |
| `headshots-100` | 100 headshots in one run | 500 | 🔧 |
| `career-headshots-500` | 500 headshots, career | 1,000 | 🔧 |
| `career-headshots-1000` | 1,000 headshots, career | 2,000 | 🔧 |

The existing `headshot.webp` is the popup for every headshot. It is not one of the 35.

### Survivor (6)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `first-night` | 1 night in one run | 200 | ✅ |
| `nights-3` | 3 nights in one run | 500 | 🔧 |
| `nights-5` | 5 nights in one run | 500 | 🔧 |
| `nights-7` | 7 nights in one run | 1,000 | 🔧 |
| `nights-10` | 10 nights in one run | 2,000 | 🔧 |
| `impossible-3` | 3 nights in one run on Impossible | 2,000 | 🔧 |

### Explorer: farthest from spawn (4)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `far-2` | 2 km from spawn | 200 | 🔧 |
| `far-5` | 5 km from spawn | 500 | 🔧 |
| `far-10` | 10 km from spawn | 1,000 | 🔧 |
| `far-25` | 25 km from spawn | 2,000 | 🔧 |

### Road: total driving (3)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `drive-10` | 10 km driven in one run | 200 | 🔧 |
| `drive-50` | 50 km driven in one run | 500 | 🔧 |
| `career-drive-250` | 250 km driven, career | 1,000 | 🔧 |

### Carnage (4)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `roadkill-50` | 50 zombies run over in one run | 200 | 🔧 |
| `blast-10` | 10 zombies with one blast | 500 | 🔧 |
| `rivals-5` | 5 rivals in one run | 500 | 🔧 |
| `career-rivals-50` | 50 rivals, career | 1,000 | 🔧 |

### Collector (3)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `found-car` | Take a car found in the world | 200 | 🔧 |
| `all-vehicles` | Own every vehicle | 1,000 | 🔧 |
| `all-weapons` | Own every weapon | 1,000 | 🔧 |

### Multiplayer (2)
| Id | Earned by | XP | Art |
|---|---|---|---|
| `battle-1` | Win a battle | 500 | 🔧 |
| `battle-10` | Win 10 battles, career | 1,000 | 🔧 |

## 5. The 29 drawn pictures, and how to replace them

They are in the game now. To repaint one, use the prompt below, save it over the file, and take its line out of `BADGES` in `scripts/build-badges.py` so the script doesn't overwrite it.

**Files:** `public/images/badges/<id>.webp`, transparent background, about 560 px wide, ideally under 90 KB. The finished ones are roughly 1.5 times as wide as they are tall. Each badge's real width ÷ height goes in its `shape` field.

**Base prompt** (fill in the three blanks from the table):

> Gritty zombie-apocalypse video game achievement badge. Centre emblem: **[EMBLEM]**. Huge cracked bone-white distressed block text "**[BIG TEXT]**", with a dark metal banner below reading "**[BANNER]**". Weathered dark steel frame, red blood splatter, thick black outline, **[TRIM]** trim. Front view, isolated on a transparent background, no other text.

**Trim follows XP**, so rarity shows at a glance: 200 = olive green, 500 = steel grey, 1,000 = blood red, 2,000 = gold with a crown.

| # | Id | Big text | Banner | Emblem | Trim |
|---|---|---|---|---|---|
| 1 | `career-kills-1000` | 1K | CAREER KILLS | skull over crossed machetes | steel |
| 2 | `career-kills-5000` | 5K | CAREER KILLS | horned skull over a pile of skulls | red |
| 3 | `career-kills-10000` | 10K | CAREER KILLS | crowned skull on a throne of bones | gold |
| 4 | `headshots-25` | 25 | HEADSHOTS | skull in a crosshair | olive |
| 5 | `headshots-50` | 50 | HEADSHOTS | skull with a bullet hole, crosshair | steel |
| 6 | `headshots-100` | 100 | HEADSHOTS | shattering skull, crossed rifles | steel |
| 7 | `career-headshots-500` | 500 | CAREER HEADSHOTS | hooded sniper skull with a scope | red |
| 8 | `career-headshots-1000` | 1000 | CAREER HEADSHOTS | crowned sniper skull, crosshair halo | gold |
| 9 | `nights-3` | 3 | NIGHTS SURVIVED | crescent moon and a zombie hand | steel |
| 10 | `nights-5` | 5 | NIGHTS SURVIVED | full moon and zombie silhouettes | steel |
| 11 | `nights-7` | 7 | NIGHTS SURVIVED | blood moon over a ruined town | red |
| 12 | `nights-10` | 10 | NIGHTS SURVIVED | crowned skull in front of a blood moon | gold |
| 13 | `impossible-3` | IMPOSSIBLE | 3 NIGHTS SURVIVED | burning demon skull, black moon | gold |
| 14 | `far-2` | 2 KM | FROM HOME | compass and dirt road | olive |
| 15 | `far-5` | 5 KM | FROM HOME | compass and mountains | steel |
| 16 | `far-10` | 10 KM | FROM HOME | skull compass, road into a storm | red |
| 17 | `far-25` | 25 KM | FROM HOME | crowned skull compass, world's edge | gold |
| 18 | `drive-10` | 10 KM | DRIVEN | worn tyre | olive |
| 19 | `drive-50` | 50 KM | DRIVEN | winged tyre and tyre tracks | steel |
| 20 | `career-drive-250` | 250 KM | CAREER DRIVEN | flaming winged wheel with a skull hub | red |
| 21 | `roadkill-50` | 50 | ROADKILLS | bloody car grille and bumper | olive |
| 22 | `blast-10` | 10 | KILLS IN ONE BLAST | grenade with a fiery explosion | steel |
| 23 | `rivals-5` | 5 | RIVALS KILLED | burning wrecked car | steel |
| 24 | `career-rivals-50` | 50 | CAREER RIVALS KILLED | masked raider skull, crossed guns | red |
| 25 | `found-car` | FINDERS KEEPERS | CAR CLAIMED | car keys with a skull key ring | olive |
| 26 | `all-vehicles` | FULL GARAGE | ALL VEHICLES OWNED | garage door, car and crossed wrenches | red |
| 27 | `all-weapons` | FULL ARMORY | ALL WEAPONS OWNED | fan of rifles and a rocket launcher | red |
| 28 | `battle-1` | VICTORY | BATTLE WON | crossed rifles and a torn flag | steel |
| 29 | `battle-10` | 10 | BATTLES WON | skull trophy with laurels | red |

A badge without a picture (no `shape` in `config/Badges.ts`) shows a plain metal plate with its name.

## 6. How it fits the code

**Progress (`gameplay/career/Progression.ts`)** gains earned badge ids, total XP, career totals (kills, headshots, rivals, metres, battles won), and how much of each run has already been counted, keyed by `runId` like `credited` is for coins. `sanitizeProgress` checks all of it. Level and rank are worked out from XP, not saved.

**Run stats (`gameplay/run/RunStats.ts`)** gain headshots, roadkills, the spawn point and the farthest distance from it. They are stored in the run save, so Continue keeps them. (The spawn point itself comes with step 2.)

**Details to get right**
- **Writing to disk:** badges save the moment they're earned. XP and career totals save every 10 seconds, and at save, quit and death.
- **Existing players:** on first load they get the badges and badge XP that their saved bests already qualify for.
- **Distance from spawn:** a straight line in world coordinates (the render origin moves), on foot or driving. In a match it's measured from the first spawn, so a respawn can't add to it.
- **Kill causes:** `zombieKilled` needs to say shot, headshot, run over or blast, with an id for each blast.
- **Multiplayer:** the host decides kills, so its `kill` message must carry the cause to the guest who earned it. Guests show the headshot popup when they fire; only the host's confirmed kill should count.
- **Testing mode** already uses its own save slot, so it can't unlock real badges.

**Bug to fix first:** `sanitizeProgress` treats a save that owns every vehicle, weapon and upgrade as an old playtest save and locks it all again. A player who honestly buys everything would lose it, and the Collector badges push players towards that.

## 7. Build order

- [x] **Step 1, rules and saving:** fix the bug above; badge list, XP, levels, ranks, career totals, existing-player unlocks; unit tests for no double counting, dying without saving, and old saves.
- [ ] **Step 2, tracking:** headshots, kill causes, blasts, distance from spawn, found cars, battles; the same in multiplayer.
- [ ] **Step 3, screens:** XP bar and level on the HUD, level-up and rank-up popups, XP breakdown on game over, rank on the main menu, badge page with progress bars.
- [x] **Step 4, art:** pictures for the 29 (drawn; painted ones can replace them any time).
- [ ] **Later:** rank beside the player's name in the multiplayer lobby; rank emblems (8 more pictures, optional).
