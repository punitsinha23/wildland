/** Rules of the survival loop that aren't about one vehicle: pickups and how a run ends. */
export const GameplayConfig = {
    pickups: {
        /** The world is split into square cells; each cell holds at most ONE pickup, and sometimes a box of ammo besides (extraAmmo). */
        cellSize: 110,
        /**
         * Chance a cell has a pickup at all, near the start … and far away (they get rarer
         * the further you go). This sets how MANY items there are.
         */
        itemChanceNear: 0.4,
        itemChanceFar: 0.2,
        /**
         * Which item it is, as shares (they don't have to add up to 1). This sets the MIX:
         * fuel and first-aid kits similarly common, weapons ~34% between them.
         */
        itemShares: { fuel: 0.34, repair: 0.34, gun: 0.24, grenade: 0.11 },
        /**
         * Guns lying around (which one: see FoundWeapons; melee weapons: see `melee`). In a town or a colony, a
         * cell nearly always has something, `armed` of those are ammo spots, and `share` of the ammo is a gun
         * instead. Out in the wild (and in what zombies drop) only `wildShare` of the ammo is.
         * Besides those, `house`: the chance of a gun in the yard of a house out in the country.
         */
        foundGuns: { share: 0.7, wildShare: 0.42, townChance: 0.9, armed: 0.55, house: 0.45 },
        /** A box of ammo on top of whatever the cell has: this chance in a town or colony, and in the wild this share of the chance of an item. */
        extraAmmo: { town: 0.35, wild: 0.28 },
        /**
         * Melee weapons, besides all that: the chance of one per cell in the town, in a colony, beside a
         * house out in the country (`yard` m from its middle) and in the wild, and which ones lie there (shares).
         */
        melee: {
            town: 0.22, colony: 0.3, house: 0.7, wild: 0.035, yard: 11.5,
            kinds: {
                town: { baton: 4, bat: 4, machete: 3, kitchenknife: 2, hammer: 2, pan: 2, fireaxe: 3, katana: 2 },
                colony: { fireaxe: 4, shovel: 4, pickaxe: 3, hammer: 3, machete: 2, bat: 1 },
                house: { kitchenknife: 5, pan: 5, bat: 3, hammer: 3, shovel: 2, fireaxe: 1 },
                wild: { fireaxe: 3, shovel: 3, machete: 3, pickaxe: 2, hammer: 1, katana: 1 },
            },
        },
        /** Which kind a box of ammo is (see Ammo): mostly rifle rounds out in the wild, more of the rarer kinds in towns. */
        ammoKinds: {
            wild: { rifle: 0.5, pistol: 0.25, shells: 0.13, sniper: 0.12 },
            town: { rifle: 0.35, pistol: 0.25, shells: 0.2, sniper: 0.2 },
        },
        /** Distance (m from spawn) over which the chance drops from near to far. */
        scarcityStart: 400,
        scarcityEnd: 5000,
        /** Spots tried per cell; the best reachable one wins (so hilly areas still get their cans). */
        candidates: 5,
        /** How strongly a spot on a trail beats a flat spot off it. */
        trailPreference: 2,
        /** Never on slopes steeper than this (degrees): you'd never reach them. */
        maxSlope: 24,
        /** Fraction of the (stock) tank one can refills / of the player's health one first-aid kit gives back (never the car's). */
        fuelAmount: 0.35,
        repairAmount: 0.4,
        /**
         * Pouring a can takes this long (s), and the truck can't move meanwhile: refuel
         * somewhere safe. Fuel cans you drive over always go into the inventory for that reason.
         */
        refuelSeconds: 5.5,
        /** Pickups you can't use right now (tank/health already ≥ this) go in the bag, one box each (see Bag). Bag full → it stays where it is. */
        storeAbove: 0.95,
        /** Below this (fuel or health) the HUD asks you to use a carried can / kit, or to find one. */
        usePromptBelow: 0.15,
        /** A carried fuel can is poured in automatically only as a last resort, below this. */
        autoRefuelBelow: 0.03,
        /** Pick up when the car is this close (m, horizontal). */
        pickupRadius: 3.5,
        /** Pickups are shown and collectable within this many cells of the car. */
        activeRadiusCells: 4,
        /** Model files (in public/). null = built-in placeholder. Any glTF/GLB works; it's scaled to `height`. */
        fuelModel: null as string | null,
        repairModel: 'models/firstaid.glb' as string | null,
        height: 0.9,
        /** The first-aid case (see scripts/build-firstaid.mjs) stands lower than a can. */
        repairHeight: 0.6,
    },
    zombies: {
        /** Most zombies alive at once (the pool size; only Hard and Impossible fill it). Lower on slow machines. */
        max: 90,
        /**
         * The dead lie there this long (s), then sink away. At most `most` of them, and always `room` places free for
         * new zombies (the living and the dead share `max`): past that, the oldest go sooner.
         */
        bodies: { seconds: 60, most: 45, room: 8 },
        /**
         * How many zombies in the active spawn ring: by day a scattered few (slow, but enough to kill you if you stand still), at night a
         * horde of `nightCount` that grows by `growthPerMinute` per minute survived, up to
         * `nightMax`. Kept well under what it takes to pin the truck (see Horde.test: ~20 hanging
         * on stall it or roll it), so a herd is dangerous but beatable if you keep moving.
         */
        dayCount: 8,
        nightCount: 30,
        growthPerMinute: 2,
        nightMax: 45,
        /** Most zombies hanging on the truck at once; the rest crowd round and block. */
        maxGrabbers: 12,
        /** Night spawn distance in metres (they're slow: much further and they'd never arrive); daytime uses an 80–140 m ring. */
        spawnMin: 60,
        spawnMax: 150,
        /** Zombies further than this from the car are recycled. */
        despawnDistance: 340,
        /** Seconds between spawns while below the target (halved at night). */
        spawnInterval: 0.35,
        /** (Speeds, notice distances and patience are per kind: see zombieTypes.) By day a zombie that gives up… */
        /** …and then ignore the truck for this long. At night they never give up. */
        dayCalm: 10,
        /** At night, a zombie that starts chasing brings every zombie within this radius (m) with it: a herd. */
        herdRadius: 45,
        /**
         * Most shamble after you, but at night some break into a run once they're close: this share of them
         * (never by day: `day` is unused), plus `perPace` × what the nights survived add to their pace (5 nights: +25%).
         * They start running within about `distance` (m).
         */
        runners: { day: 0, night: 0.35, perPace: 1, max: 0.6, distance: 90 },
        /** Hitting one faster than this (m/s, ~19 km/h) kills it; slower just shoves it. */
        killSpeed: 5.2,
        /** A kill costs the truck a little health and speed: one is nothing, a whole pack stops you among the rest. */
        killDamage: 0.008,
        killSlowdown: 0.07,
        /**
         * A body the truck hits is thrown with this share of the truck's speed forward, and
         * `throwUp + closing · throwUpPerSpeed` m/s upward: a visible arc, not a long skim.
         */
        throwForward: 0.5,
        throwUp: 3,
        throwUpPerSpeed: 0.24,
        /** On landing a body keeps only this share of its sliding speed (a hard landing bounces once). */
        landingKeep: 0.25,
        /**
         * Ground friction for bodies (Coulomb μ). A body only keeps sliding on slopes steeper
         * than atan(μ) (~27° for 0.5); on flatter ground it stops within a metre or two.
         */
        bodyFriction: 0.5,
        /** Zombies next to a slow truck claw at it: health per second for each attacker. */
        attackDamagePerSecond: 0.009,
        /** Zombies grab on while the truck is slower than this (m/s, ~22 km/h)… */
        attackMaxCarSpeed: 6,
        /** …and are shaken off above this (~32 km/h). */
        shakeOffSpeed: 9,
        attackRange: 1.1,
        /** What a zombie leaves: coins, about 1 kill in 20, and nothing else (dogs and the boss: see `coins` there). */
        coinDropChance: 0.05,
        /** …but a headshot kill leaves coins this often (worth aiming for). */
        headshotCoinChance: 0.35,
        coinsPerDrop: 10,
        /** What a man or woman can take (picked per zombie), and a crawler: 1 is a rifle bullet (M4) in the body. See FootGun.damage. */
        bulletsMin: 4,
        bulletsMax: 6,
        crawlerBullets: 3,
        /**
         * Arms and legs come off men and women. `arm`, `leg`: what one can take (as above), from a hit that cuts
         * `sever` × as well as it hurts (unless the weapon says otherwise: ZombieHit.sever). With `oneArm` they claw that
         * share as hard; with none they `bite`, from `biteRange` × as close. Without a leg they crawl (m/s, day and night).
         * A car faster than `tearSpeed` (m/s) tears bits off.
         */
        limbs: { arm: 2.2, leg: 3, sever: 0.8, oneArm: 0.6, bite: 0.35, biteRange: 0.6, crawlDay: 0.6, crawlNight: 0.95, tearSpeed: 13 },
        /**
         * Which kinds spawn, by share of new zombies: men and women alike, with a few crawlers at night.
         * `maxCrawlers` caps crawlers alive at once.
         */
        mixDay: { woman: 0.5, man: 0.5, crawler: 0, dog: 0, boss: 0 },
        mixNight: { woman: 0.44, man: 0.43, crawler: 0.13, dog: 0, boss: 0 }, // dogs and the boss come their own way: see dogs / boss
        maxCrawlers: 4,
        /**
         * Tunnels are always night: zombies lurk in them at any hour, with night senses, speed and
         * herding, for as long as they're inside. One per `metresEach` of bore, up to `max`.
         */
        /**
         * Zombie dogs: packs of `packMin`–`packMax` at night from the first night, at most `maxPacks` packs about.
         * The first comes `firstDelay` s after dark (with a howl), then one every `packInterval` s; if there's no room yet, `rest` s later.
         * Every one killed leaves `coins`. They die to
         * one bullet and to any truck faster than `killSpeed`, and never grab: they circle you, dart in and bite
         * (`bite`: a share of your health on foot, every `biteEvery` s each), and back off to circle again.
         */
        dogs: {
            packMin: 2, packMax: 3, maxPacks: 1, firstDelay: 30, packInterval: 110, rest: 30, coins: 20,
            killSpeed: 3, bite: 0.05, biteEvery: 1.3, biteRange: 0.9, retreat: 0.9,
            /** Circle at about this distance (m) before going in; each dog keeps its own side. */
            circle: 6,
            /** Aim assist counts a dog this much nearer than it is (they're quick and small). */
            aimBias: 0.6,
        },
        /**
         * The boss: one at a time, at night from the `fromNight`th night (once a night, `delay` s after dark), never in tunnels.
         * Slow (walk 1.4 m/s) but tough (`hp` bullets, a headshot counts `headshot`, a grenade `blast`) and too heavy to run over:
         * a truck hitting it at speed takes `ramHp` per m/s off it, and comes off worse (`ramDamage`, and nearly stops).
         * Every power has a warning (wind-up) and a recovery, so there's always time to get away or shoot back:
         *   charge — roars for `chargeWindup` s, then runs at `chargeSpeed` straight at where you were, up to `chargeRange` m;
         *            hits for `chargeDamage` (on foot) / `chargeCarDamage` (truck); missing leaves it dazed `daze` s.
         *   slam   — within `slamRange` m: raises its arms `slamWindup` s, then smashes the ground: `slamDamage` and a
         *            knock-back to whoever is within `slamRadius`, and throws (kills) the zombies there too.
         *   call   — a roar that brings every zombie within `callRadius` m after you; no new ones.
         * Below `enrage` health it's angrier: cooldowns × `enragedCooldown`, walk × `enragedSpeed`.
         * It turns up `spawnMin`–`spawnMax` m away and walks your way; once it spots you (zombieTypes.boss.notice…)
         * it roars and runs at you at `runSpeed` (× `enragedSpeed` when enraged): slower than you run. It gives up beyond `giveUp` m (and at dawn), and walks off. Killing it always leaves `coins`
         * and `ammo` boxes of rifle rounds, and then either a gun (`gunChance`) or supplies: a first-aid kit, a fuel can and `grenades`.
         */
        boss: {
            fromNight: 1, delay: 75, hp: 50, headshot: 2, blast: 6,
            spawnMin: 45, spawnMax: 65, runSpeed: 5,
            walkSpeed: 1.4, enrage: 0.3, enragedSpeed: 1.12, enragedCooldown: 0.6, giveUp: 150,
            chargeWindup: 1.2, chargeSpeed: 7, chargeRange: 25, chargeMin: 9, chargeCooldown: 12, daze: 2, chargeRecover: 0.8,
            chargeDamage: 0.3, chargeCarDamage: 0.12, chargeShove: 9,
            slamRange: 4, slamRadius: 4.5, slamWindup: 0.9, slamRecover: 1.3, slamCooldown: 8, slamDamage: 0.25, slamCarDamage: 0.06, slamShove: 7,
            callRadius: 60, callCooldown: 30, callTime: 2.2,
            ramHp: 0.4, ramDamage: 0.06, ramSlowdown: 0.6,
            coins: 100, ammo: 2, gunChance: 0.5, grenades: 2,
        },
        tunnel: {
            max: 16,
            metresEach: 9,
            /** Seconds between spawns. */
            interval: 0.7,
            /** Spawn this far from the truck (m): closer behind it than ahead, where you'd see them pop in. */
            minAhead: 70,
            minBehind: 35,
            maxDistance: 150,
        },
    },

    /**
     * The kinds of zombie. Speeds in m/s, distances in m. They shamble, except the ones that run (`runSpeed`, 0 = never; see zombies.runners):
     * faster than you walk, slower than you run.
     * Any of them can be run over; men and women grab and claw at a slow truck, a `crawler` blows up next to it.
     */
    zombieTypes: {
        woman: {
            model: 'models/zombie-woman', texture: 'textures/zombie-woman.webp', detail: 'textures/zombie-woman-detail.webp', gore: 0.2 /* she's painted bloody already */,
            // By day: slow and never runs, but notices you within 35 m and keeps coming for two minutes, until
            // you're ~63 m away (1.8 × notice): stand still among them and they'll kill you. At night: relentless herd.
            walkSpeed: 0.6, chaseSpeedDay: 0.95, chaseSpeedNight: 1.3, runSpeed: 4.3,
            noticeDay: 35, noticeNight: 85, dayPatience: 120, herds: true, grabs: true, explodes: false,
            radius: 0.35, clawMultiplier: 1,
        },
        man: {
            // Heavier and a little slower, but he hits as hard.
            model: 'models/zombie-man', texture: 'textures/zombie-man.webp', detail: 'textures/zombie-man-detail.webp',
            walkSpeed: 0.5, chaseSpeedDay: 0.85, chaseSpeedNight: 1.15, runSpeed: 4.1,
            noticeDay: 35, noticeNight: 85, dayPatience: 120, herds: true, grabs: true, explodes: false,
            radius: 0.35, clawMultiplier: 1,
        },
        crawler: {
            // Crawls at the truck and blows up next to it — taking any zombies nearby with it.
            model: 'models/zombie-crawler', texture: 'textures/zombie-man.webp',
            walkSpeed: 0.4, chaseSpeedDay: 0.7, chaseSpeedNight: 0.95, runSpeed: 0,
            noticeDay: 30, noticeNight: 70, dayPatience: 40, herds: false, grabs: false, explodes: true,
            radius: 0.5, clawMultiplier: 0,
        },
        dog: {
            // Fast and fragile, in packs at night (see zombies.dogs): trots up, gallops in. Faster than you can run.
            model: 'models/zombie-dog', texture: 'textures/zombie-dog.webp', detail: 'textures/zombie-dog-detail.webp', gore: 0.5,
            walkSpeed: 1.2, chaseSpeedDay: 3, chaseSpeedNight: 4.5, runSpeed: 8,
            noticeDay: 25, noticeNight: 90, dayPatience: 30, herds: false, grabs: false, explodes: false,
            radius: 0.4, clawMultiplier: 0.5,
        },
        boss: {
            // The big one (see zombies.boss): plods, charges, slams, calls the horde.
            model: 'models/zombie-boss', texture: 'textures/zombie-boss.webp',
            walkSpeed: 1.5, chaseSpeedDay: 1.4, chaseSpeedNight: 1.4, runSpeed: 0,
            noticeDay: 25, noticeNight: 35 /* how near before it spots you */, dayPatience: 60, herds: false, grabs: false, explodes: false,
            radius: 0.8, clawMultiplier: 0,
        },
    },

    /**
     * Zombies killed with a melee weapon leave a bone; you carry `max`. Thrown (up to `throwRange` m), it draws every dog within
     * `smell` m: they leave you alone and gnaw it for `chew` s in all. Nobody comes: it's gone after `lies` s.
     */
    bones: { max: 8, throwRange: 18, smell: 45, chew: 10, lies: 40 },
    /** The roof gun and grenades. */
    weapons: {
        maxGrenades: 5,
        /** Shots per second while F is held. */
        fireRate: 6,
        /** The rifle's range (m), in both aim modes: nothing further away can be targeted or hit. */
        range: 35,
        /** Automatic aim: targets within this half-angle (rad) of straight ahead. */
        autoCone: 1.05,
        /** Manual aim: targets this close to where the camera looks (rad). */
        manualCone: 0.09,
        /** Grenades: seconds on the ground before going off; how far you can throw (m). */
        grenadeFuse: 0.55,
        /** The gun in the car window: its damage × this, for zombies (1 = an M4 bullet). */
        carDamage: 1.8,
        throwRange: 22,
        /** With this many zombies within 6 m of the truck, the grenade goes down right beside you. */
        surroundedCount: 3,
    },

    /** Crawler blasts and grenades. */
    explosions: {
        /** A crawler starts its fuse this close to the truck (m)… */
        crawlerTrigger: 2.2,
        /** …and goes off this many seconds later (or at once if run over or shot). */
        crawlerFuse: 0.7,
        /** Zombies within this radius of any blast die (m). */
        radius: 7,
        /** A crawler blast right next to the truck costs this much health (less further away; grenades never). */
        crawlerDamage: 0.08,
        /** …and shoves it (N·s at the centre). */
        crawlerShove: 9000,
    },
    /** What a crowd does to the truck (forces in newtons, per zombie). See HordePhysics.ts. */
    horde: {
        /** A grabbing zombie holds the truck back: ~20 of them can stall it. */
        grabDrag: 650,
        /** …pushes inward… */
        shove: 500,
        /**
         * …and heaves its side up (peak; half on average) in a rhythm at this rate. Tuned with
         * maxGrabbers: all 12 on one side roll a stopped truck; a crowd split round it (8/4) can't.
         */
        lift: 1900,
        rockHz: 0.8,
        /** Height above the truck's centre where they grab (higher = more leverage to tip it). */
        grabHeight: 0.6,
        /** A zombie in the way resists being pushed (driving slowly into a crowd). */
        block: 1800,
        blockHeight: 0.1,
    },
    /**
     * The difficulty picked on the main menu, as multipliers on everything else here:
     * `items` = how common pickups (and fuel / weapon drops) are, `zombies` = how many there are
     * by day, by night and in tunnels, and how fast they're replaced; `rivals` = how many rival
     * survivors by day, and how tough and deadly they are.
     */
    /**
     * Multiplayer: pickups are shared (whoever drives over one first takes it, for everyone), so
     * a match puts more in the world. Multiplies the difficulty's `items`: how many cells hold a
     * fuel can, first-aid kit, rifle or grenade, and how often zombies drop fuel and weapons.
     * Fixed per match (not per player count) so every player's world has the same pickups.
     */
    multiplayer: {
        items: 2,
    },
    difficultyLevels: {
        easy: { name: 'Easy', items: 1.5, zombies: 0.6, rivals: 0.7, hint: 'More items, fewer zombies.' },
        medium: { name: 'Medium', items: 1, zombies: 1, rivals: 1, hint: 'The way it\'s meant to be.' },
        hard: { name: 'Hard', items: 0.65, zombies: 1.5, rivals: 1.3, hint: 'Items are rare. The hordes are big.' },
        impossible: { name: 'Impossible', items: 0.35, zombies: 2, rivals: 1.6, hint: 'Almost nothing to find. They\'re everywhere.' },
    },
    /**
     * The longer you last, the harder it gets (M8). Each night survived makes zombies faster
     * and brings more of them out by day. (The night horde also grows by the minute, see
     * zombies.growthPerMinute, and fuel gets scarcer with distance, see pickups.scarcity*.)
     */
    difficulty: {
        /** Zombie speed +5% per night survived… */
        pacePerNight: 0.05,
        /** …up to +25%. */
        maxPace: 1.25,
        /** Extra daytime zombies per night survived, up to `maxDayExtra`. */
        dayZombiesPerNight: 2,
        maxDayExtra: 6,
    },
    /**
     * Rain showers (M9). Times are seconds of play. Rain darkens the sky, thickens the fog and
     * makes the ground slippery; the ground stays wet for a while after the rain stops.
     */
    weather: {
        /**
         * Weather spells (game hours; a game day is 12 real minutes at normal speed: 4 of day, 8 of night): days of
         * clear, hazy sunshine with no rain at all, then days of storm: a dark sky, wind, showers that
         * come and go (day and night) and thunder. The first day of a run has its own opening, below.
         * Later: more kinds (snow, fog…) take turns the same way.
         */
        spells: {
            clear: { hours: [24, 60] as [number, number], overcast: 0.12 },
            storm: { hours: [24, 36] as [number, number], overcast: 0.8 },
            /** Game hours for the sky to cover over or clear when the weather turns. */
            turnHours: 2,
        },
        /**
         * The first day (real seconds of play, however fast the clock runs): sunshine, then the sky slowly
         * covers over and the wind gets up, then the rain comes.
         */
        opening: { sunny: [60, 110] as [number, number], coverSeconds: 80, rainAfter: [0, 20] as [number, number] },
        /**
         * The storm's wind: `easeSeconds` to follow the weather; between gusts it drops to `lull` of its strength.
         * On foot, walking straight into a full gust costs `drag` of your speed.
         */
        wind: {
            easeSeconds: 5, lull: 0.45, gustSeconds: [1.6, 4] as [number, number], lullSeconds: [1.8, 5] as [number, number],
            riseSeconds: 0.55, fallSeconds: 1.5, drag: 0.1,
        },
        /** In a storm the first shower comes after this long (seconds of play)… */
        firstRain: [40, 100] as [number, number],
        /** …then dry spells and showers take turns: mostly wet. */
        clearSeconds: [90, 200] as [number, number],
        rainSeconds: [150, 320] as [number, number],
        /** Seconds for rain to build up / die away. */
        fadeSeconds: 20,
        /** Tyre grip on soaked ground (multiplier on μ). */
        wetGrip: 0.8,
        /** Soaked ground takes this long to dry after the rain stops. */
        dryingSeconds: 60,
        /** In heavy rain (above `thunderRain`), lightning and thunder every so often (s between strikes). */
        thunderRain: 0.35,
        thunderGap: [8, 26] as [number, number],
    },
    run: {
        /** No saving while a zombie within this distance (m) is after you: get away first. */
        saveSafeDistance: 60,
        /** Fuel fraction below which the HUD warns and the compass points to the nearest can. */
        lowFuel: 0.2,
        guideFuel: 0.25,
        /** Out of fuel in a match (alone you can get out and walk): you are wrecked once the car has (nearly) stopped for this long… */
        stalledSeconds: 2.5,
        /** …or this long after the tank ran dry, even if it's still rolling down a long hill. */
        maxCoastSeconds: 20,
    },
};
