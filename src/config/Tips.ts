import type { Action } from '@/input/InputManager';

/**
 * One-time tips for new players (M9 onboarding). Each shows the first time its moment
 * happens (see Game.tips), once per player, never again; Settings can show them all again.
 * Texts take the device into account: keys on a keyboard, buttons on a phone.
 */
export type TipId = 'beams' | 'lowFuel' | 'storedCan' | 'firstKill' | 'coins' | 'grabbed' | 'night' | 'save' | 'getOut' | 'deadCar' | 'sprint' | 'stranded' | 'dogs' | 'boss' | 'swim' | 'knockout';

export interface TipContext { touch: boolean; key: (a: Action) => string }

export const Tips: Record<TipId, { title: string; text: (c: TipContext) => string }> = {
    beams: {
        title: 'Look for coloured outlines',
        text: () => 'Orange is fuel, green a first-aid kit, red grenades, gold a new gun. Ammo has its gun\'s colour: blue rifle, white pistol, pink shells, purple sniper. Walk or drive through one to pick it up.',
    },
    lowFuel: {
        title: 'Keep the tank topped up',
        text: () => 'When fuel runs low the compass points to the nearest can. Run dry and you\'re walking.',
    },
    storedCan: {
        title: 'Refuelling takes time',
        text: (c) => `${c.touch ? 'Tap the fuel button' : `Press ${c.key('useFuel')}`} to pour a can in. It takes about 5 seconds and the truck can't move, so do it somewhere safe.`,
    },
    knockout: {
        title: 'Knocked out, not dead',
        text: () => 'Blunt things like the bat, hammer and shovel only knock zombies out: they get up again. Finish them with a blade or a gun, or run.',
    },
    firstKill: {
        title: 'Run them down',
        text: () => 'Hit a zombie faster than ~16 km/h to kill it. Some drop coins: drive over them to collect.',
    },
    coins: {
        title: 'Coins buy upgrades',
        text: () => 'Save the game to bank them: if you die, unsaved coins are gone. Spend them in the Garage on armour, engine and more.',
    },
    grabbed: {
        title: 'They\'re hanging on!',
        text: (c) => `Speed up past ~32 km/h to shake them off. ${c.touch ? 'Grenade' : c.key('grenade')} clears a crowd.`,
    },
    night: {
        title: 'Night: the horde wakes',
        text: () => 'Most are slow, but some run at you, and they never give up. Keep moving, don\'t get surrounded, and shoot crawlers before they reach you: they explode.',
    },
    getOut: {
        title: 'You can get out',
        text: (c) => `Stop and ${c.touch ? 'tap the car button' : `press ${c.key('enterExit')}`} to go on foot. ${c.touch ? '' : 'Left click shoots, right click opens the scope. '}The M4 uses your rifle ammo; the pistol never runs out. ${c.touch ? 'Tap the hand button' : `Press ${c.key('holster')}`} to put the guns away and run faster.`,
    },
    deadCar: {
        title: 'Find another car',
        text: (c) => `Replacement cars are in town. Follow the compass and take one when you reach it. ${c.touch ? 'Tap the car button' : `Press ${c.key('enterExit')}`} beside a working car. Wrecked cars never start again.`,
    },
    sprint: {
        title: 'Empty hands, fast legs',
        text: (c) => `${c.touch ? 'Push the stick all the way forward' : `Hold ${c.key('boost')} and run straight ahead`}: you get faster and faster, until your stamina runs out. ${c.touch ? 'The hand button' : `${c.key('holster')} or a click`} brings the gun back out.`,
    },
    swim: {
        title: 'You can swim',
        text: () => 'Zombies won\'t follow you into the water. But you can\'t shoot in it, and when your breath runs out you drown, so get back to the shore in time.',
    },
    dogs: {
        title: 'Dogs!',
        text: () => 'Zombie dogs hunt in packs at night. They\'re faster than you can run, circle round and dart in to bite, but one bullet drops each one, and any car runs them over. Zombies killed with a blade leave bones: throw one and the dogs go for that instead.',
    },
    boss: {
        title: 'The Brute',
        text: () => 'It walks until it sees you, then runs at you, but you run faster: keep your distance. It takes a lot of bullets: aim for the head. When it roars and lowers its head it\'s about to charge in a straight line: step aside, and shoot it while it\'s dazed. Don\'t stand next to it when it raises its arms, and don\'t try to run it over.',
    },
    stranded: {
        title: 'Out of fuel, not out of luck',
        text: () => 'Get out and walk: follow the compass to a can and bring it back, or take the next car you find.',
    },
    save: {
        title: 'Save your run',
        text: (c) => `Pause (${c.touch ? 'top-right button' : c.key('pause')}) and Save game to keep this run and its coins. You can\'t save while zombies are chasing you.`,
    },
};
