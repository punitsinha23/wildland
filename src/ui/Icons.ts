/**
 * The game's icons: small inline SVGs drawn in the current text colour (so CSS sets their
 * colour), crisp at any size, no image files. Use `icon('fuel')` wherever a symbol is needed.
 */
const SHADE = 'rgba(0,0,0,0.32)';

const PATHS = {
    // Jerry can with an X-ridge and a spout.
    fuel: `<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h7A1.5 1.5 0 0 1 14 4.5V20h1v1.5H3V20h1z" fill="currentColor"/>
           <rect x="6" y="5.5" width="6" height="4.5" rx="0.8" fill="${SHADE}"/>
           <path d="M14 8h2.2a1.3 1.3 0 0 1 1.3 1.3v7.2a1.25 1.25 0 0 0 2.5 0V8.2L17.6 5.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Wrench.
    health: `<path d="M20.6 6.8a5.2 5.2 0 0 1-6.9 5L6.9 18.6a2.1 2.1 0 1 1-3-3l6.8-6.8a5.2 5.2 0 0 1 6-6.9l-3.2 3.2.9 2.6 2.6.9z" fill="currentColor"/>`,
    // Heart (your own health, on foot).
    heart: `<path d="M12 20.5C5 15.4 2.5 12 2.5 8.4A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 9.5 1.8c0 3.6-2.5 7-9.5 12.1z" fill="currentColor"/>`,
    // Lightning bolt (stamina, on foot).
    stamina: `<path d="M13.5 2L4.5 13.5h6L9 22l10-12.5h-6.5z" fill="currentColor"/>`,
    // Bubbles over water (breath, swimming).
    breath: `<circle cx="9" cy="8.5" r="4.6" fill="currentColor"/><circle cx="16.8" cy="5" r="2.4" fill="currentColor"/><circle cx="16.4" cy="12" r="1.7" fill="currentColor"/>
             <path d="M2.5 18.5c1.6-1.8 3.2-1.8 4.8 0s3.2 1.8 4.8 0 3.2-1.8 4.8 0 3 1.8 4.6 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
    // Open hand (guns away).
    hand: `<path d="M8 21.5c-2-1.6-4.4-5-5.2-6.9-.5-1.3 1-2.2 2-1.2L7 15.5V5.4a1.4 1.4 0 0 1 2.8 0V11h.6V3.6a1.4 1.4 0 0 1 2.8 0V11h.6V4.8a1.4 1.4 0 0 1 2.8 0v6.8h.6V7.6a1.35 1.35 0 0 1 2.7 0v7.2c0 3-1.4 5.2-3 6.7z" fill="currentColor"/>`,
    // Skull (zombies killed).
    car: `<path d="M3 17v-4.5l2.2-5.2A2 2 0 0 1 7 6h10a2 2 0 0 1 1.8 1.3L21 12.5V17z" fill="currentColor"/><path d="M6.2 11.5L7.6 8h8.8l1.4 3.5z" fill="${SHADE}"/><circle cx="7" cy="17.5" r="2.3" fill="currentColor"/><circle cx="17" cy="17.5" r="2.3" fill="currentColor"/>`,
    skull: `<path d="M12 2.5c-5 0-8.5 3.5-8.5 8 0 2.6 1.2 4.5 3 5.7V19a1 1 0 0 0 1 1h1.6v-2.2h1.5V20h2.8v-2.2h1.5V20h1.6a1 1 0 0 0 1-1v-2.8c1.8-1.2 3-3.1 3-5.7 0-4.5-3.5-8-8.5-8z" fill="currentColor"/>
            <circle cx="8.7" cy="10.8" r="2.1" fill="${SHADE}"/><circle cx="15.3" cy="10.8" r="2.1" fill="${SHADE}"/>
            <path d="M12 13.3l-1.1 2h2.2z" fill="${SHADE}"/>`,
    // Coin.
    coin: `<circle cx="12" cy="12" r="9" fill="currentColor"/>
           <circle cx="12" cy="12" r="6.3" fill="none" stroke="${SHADE}" stroke-width="1.4"/>
           <path d="M12 8.3v7.4" stroke="${SHADE}" stroke-width="2" stroke-linecap="round"/>`,
    // Three rifle rounds (ammo).
    ammo: `<path d="M4 9.5c0-3.4 1.4-5.6 2.5-7 1.1 1.4 2.5 3.6 2.5 7V21H4zM9.75 9.5c0-3.4 1.4-5.6 2.25-7 .85 1.4 2.25 3.6 2.25 7V21h-4.5zM15 9.5c0-3.4 1.4-5.6 2.5-7 1.1 1.4 2.5 3.6 2.5 7V21h-5z" fill="currentColor"/>
           <path d="M4 12h5M9.75 12h4.5M15 12h5" stroke="${SHADE}" stroke-width="1.6"/>`,
    // Machine gun: receiver, barrel, stock and a box magazine.
    lmg: `<rect x="4" y="9.2" width="16" height="4.6" rx="1.5" fill="currentColor"/>
          <path d="M19.5 10.2H23v2.4h-3.5z" fill="currentColor"/>
          <path d="m4 9.6-3 .9v3l3 .9z" fill="currentColor"/>
          <rect x="8.1" y="13.4" width="4.6" height="4.2" rx="0.7" fill="currentColor"/>
          <rect x="11.1" y="6.4" width="5.2" height="1.8" rx="0.5" fill="currentColor"/>
          <path d="M7 11.5h10M14 12.6h6" stroke="${SHADE}" stroke-width="1.1"/>`,
    // Sniper: long barrel, scope and bipod.
    sniper: `<path d="M2 10.6h20v1.9H2z" fill="currentColor"/>
             <path d="M1.2 8.4h4.2v4.4H1.2z" fill="currentColor"/>
             <path d="M7.8 7.1h5.8v2.7H7.8zM9.4 4.9h2.6v2.2H9.4z" fill="currentColor"/>
             <path d="M9.4 12.7h2.5v3.8H9.4z" fill="currentColor"/>
             <path d="M4.2 12.7l-2.2 4.2M6.2 12.7l2.2 4.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
             <path d="M15.8 11h3.6" stroke="${SHADE}" stroke-width="1.3"/>`,
    // Rocket launcher: tube, cone warhead and a sight.
    rocket: `<rect x="3" y="10.1" width="14.4" height="3.8" rx="1.7" fill="currentColor"/>
             <path d="M17.4 8.4L22.6 12l-5.2 3.6z" fill="currentColor"/>
             <path d="M3 10.1L.8 8.6v7L3 14z" fill="currentColor"/>
             <rect x="9.1" y="6.6" width="4.8" height="1.9" rx="0.6" fill="currentColor"/>
             <rect x="12.6" y="13.7" width="2.2" height="4.1" rx="0.7" fill="currentColor"/>
             <path d="M5 12h9" stroke="${SHADE}" stroke-width="1.2"/>`,
    // A bone.
    bone: `<path d="M7.2 14.6l7.4-7.4" stroke="currentColor" stroke-width="3.6"/><g fill="currentColor"><circle cx="4.6" cy="15.2" r="2.9"/><circle cx="8.8" cy="19.4" r="2.9"/><circle cx="15.2" cy="4.6" r="2.9"/><circle cx="19.4" cy="8.8" r="2.9"/><path d="M5.6 13.4l8-8 5 5-8 8z"/></g>`,
    // Hand grenade.
    grenade: `<ellipse cx="11" cy="14.5" rx="6.6" ry="7.2" fill="currentColor"/>
              <rect x="8.3" y="4.6" width="5.4" height="3.4" rx="0.9" fill="currentColor"/>
              <path d="M13.2 5.2l4.6-1.8 1.2 2.6-4.4 1.8" fill="currentColor"/>
              <circle cx="19.5" cy="3.6" r="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/>
              <path d="M4.6 12.5h12.8M4.6 16.5h12.8M11 7.5v14" stroke="${SHADE}" stroke-width="1.3"/>`,
    // Crescent moon (nights survived).
    moon: `<path d="M15.5 3.2A9 9 0 1 0 20.8 15 7.2 7.2 0 0 1 15.5 3.2z" fill="currentColor"/>`,
    // Sun: a disc and rays (clear weather).
    sun: `<circle cx="12" cy="12" r="4.6" fill="currentColor"/>
          <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    // Road running into the distance (distance driven).
    road: `<path d="M9.6 3h4.8l6.1 18h-17z" fill="currentColor"/>
           <path d="M12 5v2.4M12 10v3M12 16v4" stroke="${SHADE}" stroke-width="1.6" stroke-linecap="round"/>`,
    pause: `<rect x="6" y="4.5" width="4.2" height="15" rx="1" fill="currentColor"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1" fill="currentColor"/>`,
    dice: `<rect x="3.5" y="3.5" width="17" height="17" rx="3.5" fill="currentColor"/>
           <circle cx="8.3" cy="8.3" r="1.6" fill="${SHADE}"/><circle cx="12" cy="12" r="1.6" fill="${SHADE}"/><circle cx="15.7" cy="15.7" r="1.6" fill="${SHADE}"/>
           <circle cx="15.7" cy="8.3" r="1.6" fill="${SHADE}"/><circle cx="8.3" cy="15.7" r="1.6" fill="${SHADE}"/>`,
    emote: `<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8.8" cy="9.8" r="1.4" fill="currentColor"/><circle cx="15.2" cy="9.8" r="1.4" fill="currentColor"/><path d="M7.8 14.2c1.8 3 6.6 3 8.4 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
    kneel: `<circle cx="15.4" cy="6.4" r="2.4" fill="currentColor"/><path d="M12.6 8.6l-3.4 6.2 5.6 4.4H5.4M12.8 9.8l1.4 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    sit: `<circle cx="8" cy="5.4" r="2.4" fill="currentColor"/><path d="M7.4 9.4L6 18.6l6.8-6 4.2 6.2h2.2M8.4 11.4l4.4 1.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    chevrons: `<path d="M5 9.5l7-5 7 5M5 14.5l7-5 7 5M5 19.5l7-5 7 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    // A machete and a hammer's worth of trouble: crossed blade and axe.
    melee: `<path d="M3.2 3.2c5 .6 9.400 3.600 12.300 8.300l-2 2C9.600 10.700 5.800 7.600 3.200 3.200zM14.300 14.500l1.700-1.700 4.800 5.400-2.200 2.300z" fill="currentColor"/><path d="M4.600 20.200L16.500 7.200" stroke="currentColor" stroke-width="2.300" stroke-linecap="round"/><path d="M13.800 5.600l3.400-2.800c2.600.6 4 2.300 4.200 5l-3 3.200z" fill="currentColor"/>`,
    crouch: `<circle cx="13.5" cy="4.6" r="2.4" fill="currentColor"/><path d="M11.2 8.2l-2.6 5.6 4.3 1.6-1.4 5.8M13 9.5l4.2 2.4M9.6 11.4l-3.2 1.5M12.9 15.4l4.4.6v4.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    play: `<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>`,
    gear: `<circle cx="12" cy="12" r="6.6" fill="none" stroke="currentColor" stroke-width="3.6" stroke-dasharray="3.1 2.08"/>
           <circle cx="12" cy="12" r="4.8" fill="none" stroke="currentColor" stroke-width="2.2"/>`,
    soundOn: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/>
              <path d="M15 9a4.2 4.2 0 0 1 0 6M17.4 6.6a7.6 7.6 0 0 1 0 10.8" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/>`,
    soundOff: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/>
               <path d="M15.5 9.5l5 5M20.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    flip: `<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
           <path d="M4 3.8v4.8h4.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Boost: speed lines and a forward chevron.
    boost: `<path d="M3 8h7M3 12h5M3 16h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            <path d="M12.5 6l7 6-7 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Handbrake lever.
    handbrake: `<path d="M7 21v-9a5 5 0 0 1 10 0v9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
                <circle cx="12" cy="6" r="2.6" fill="currentColor"/>
                <path d="M5 21h14" stroke="${SHADE}" stroke-width="2.4" stroke-linecap="round"/>`,
    // Full screen: corners pointing out / in.
    expand: `<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    /** The iPhone's Share button: a box with an arrow coming out of the top. */
    share: `<path d="M8 9H5.5v11.5h13V9H16M12 15V3M8 6.5L12 2.8l4 3.7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
    shrink: `<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Phone on its side (the "turn your phone" cover).
    phone: `<rect x="2.5" y="6.5" width="19" height="11" rx="2.2" fill="none" stroke="currentColor" stroke-width="2"/>
            <circle cx="18.6" cy="12" r="1.1" fill="currentColor"/>`,
    // Garage upgrades: armour plate, ram bumper, tyre.
    shield: `<path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" fill="currentColor"/>
             <path d="M12 6.5v11" stroke="${SHADE}" stroke-width="1.6" stroke-linecap="round"/>`,
    ram: `<rect x="2.5" y="9" width="19" height="6" rx="1.6" fill="currentColor"/>
          <path d="M6 9V6.5M12 9V6.5M18 9V6.5M6 15v2.5M12 15v2.5M18 15v2.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
    tyre: `<circle cx="12" cy="12" r="9.5" fill="currentColor"/><circle cx="12" cy="12" r="4.6" fill="${SHADE}"/>
           <circle cx="12" cy="12" r="2" fill="currentColor"/>
           <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" stroke="${SHADE}" stroke-width="1.4"/>`,
    // Tip: a light bulb.
    bulb: `<path d="M12 2.5a6.5 6.5 0 0 0-3.9 11.7c.6.5.9 1.1.9 1.8v.5h6v-.5c0-.7.3-1.3.9-1.8A6.5 6.5 0 0 0 12 2.5z" fill="currentColor"/>
           <path d="M9.2 18.8h5.6M10 21.3h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    // Rain: a cloud with drops.
    rain: `<path d="M7 14.5a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 6.8a3.9 3.9 0 0 1-.6 7.7z" fill="currentColor"/>
           <path d="M8 17.5l-1 2.5M12.5 17.5l-1 2.5M17 17.5l-1 2.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    // Save game: a floppy disk.
    save: `<path d="M4 3.5h12.5L20.5 7.5v13H4z" fill="currentColor"/><rect x="7" y="3.5" width="8" height="5" fill="${SHADE}"/>
           <rect x="7" y="12.5" width="10" height="6" rx="1" fill="${SHADE}"/>`,
    // Personal bests.
    trophy: `<path d="M7 3.5h10v5.5a5 5 0 0 1-10 0z" fill="currentColor"/>
             <path d="M7 5.5H4.2v1.6A3.4 3.4 0 0 0 7.6 10.5M17 5.5h2.8v1.6a3.4 3.4 0 0 1-3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.8"/>
             <path d="M12 14v3.5M8 20.5h8M9.5 17.5h5v3h-5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
    // Garage: a roof over a door.
    garage: `<path d="M2.5 10.5L12 4l9.5 6.5V21h-3.2v-8.5H5.7V21H2.5z" fill="currentColor"/>
             <path d="M7.5 14.5h9M7.5 17.5h9" stroke="currentColor" stroke-width="1.7"/>`,
    // A door in its frame, with a handle.
    door: `<path d="M4.500 21.500v-19h15v19" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.500 5h9v16.500h-9z" fill="currentColor"/>
           <circle cx="14.300" cy="13.500" r="1.300" fill="${SHADE}"/>`,
    // Camera / view mode.
    scope: `<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1.500v6M12 16.500v6M1.500 12h6M16.500 12h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5"/>`,
    /** An eye: look around. */
    eye: `<path d="M2 12.500C4.600 8 8 5.700 12 5.700s7.400 2.300 10 6.800c-2.600 4.500-6 6.800-10 6.800S4.600 17 2 12.500z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12.500" r="3.200" fill="currentColor"/>`,
    camera: `<path d="M3.5 7.5h4l1.6-2.2h5.8L16.5 7.5h4A1.5 1.5 0 0 1 22 9v9a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18V9a1.5 1.5 0 0 1 1.5-1.5z" fill="currentColor"/>
             <circle cx="12" cy="13.2" r="4" fill="${SHADE}"/><circle cx="12" cy="13.2" r="2.3" fill="currentColor"/>`,
    keyboard: `<rect x="2" y="5.500" width="20" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 9.500h.01M10 9.500h.01M14 9.500h.01M18 9.500h.01M6 13h.01M18 13h.01M9.500 14.500h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
    // The touch buttons' own pictures: one round, change guns, jump.
    round: `<g transform="rotate(40 12 12)" fill="currentColor"><path d="M12 1c2.500 2 3.600 4.600 3.600 7.600v1.400H8.400V8.600C8.400 5.600 9.500 3 12 1z"/><path d="M8.400 11.400h7.200v8H8.400zM7.600 20.600h8.800v2.200H7.600z"/></g>`,
    swap: `<path d="M4 8.500h15M15 4.500l4 4-4 4M20 16H5M9 12l-4 4 4 4" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/>`,
    jump: `<path d="M5.500 11.500L12 5l6.500 6.500M5.500 18.500L12 12l6.500 6.500" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>`,
    // Zombie silhouettes for the guide. Runner: mid-sprint, arms reaching forward.
    // Walker: upright and stiff, both arms straight out, dragging a foot.
    // Crawler: flat on the ground, pulling itself forward, with a spark (it explodes).
    warning: `<path d="M12 3.2L22 20H2z" fill="currentColor"/><path d="M12 9.5v5" stroke="${SHADE}" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.2" fill="${SHADE}"/>`,
    // First-aid case with a cross; the HUD's red cross and objective sign.
    medkit: `<path d="M8.500 6V4.800A1.800 1.800 0 0 1 10.300 3h3.400a1.800 1.800 0 0 1 1.800 1.800V6H20a1.800 1.800 0 0 1 1.800 1.800v10.900a1.800 1.800 0 0 1-1.800 1.800H4a1.800 1.800 0 0 1-1.800-1.800V7.800A1.800 1.800 0 0 1 4 6zm1.700 0h3.600V4.800h-3.600z" fill="currentColor" fill-rule="evenodd"/>
             <path d="M10.600 8.800h2.800v3h3v2.800h-3v3h-2.800v-3h-3v-2.800h3z" fill="#efe9dc"/>`,
    objective: `<path d="M12 1.500L22.500 12 12 22.500 1.500 12z" fill="currentColor"/><path d="M12 6.500v7" stroke="#120d06" stroke-width="2.400" stroke-linecap="round"/><circle cx="12" cy="17" r="1.400" fill="#120d06"/>`,
    plus: `<path d="M10 3.5h4v6.5h6.5v4H14v6.5h-4V14H3.5v-4H10z" fill="currentColor"/>`,
    // Two people: one in front, one behind.
    people: `<circle cx="15.5" cy="7.5" r="3.2" fill="currentColor" opacity="0.7"/><path d="M10.5 19.5c.3-4 2.3-6.5 5-6.5s4.7 2.5 5 6.5z" fill="currentColor" opacity="0.7"/>
        <circle cx="8.5" cy="8.5" r="3.6" fill="currentColor"/><path d="M2.5 21c.3-4.6 2.7-7.3 6-7.3s5.7 2.7 6 7.3z" fill="currentColor"/>`,
    // A backpack: the bag.
    bag: `<path d="M9 5.2V4a3 3 0 0 1 6 0v1.2" fill="none" stroke="currentColor" stroke-width="1.8"/>
          <path d="M4.5 10a5 5 0 0 1 5-5h5a5 5 0 0 1 5 5v9.5a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" fill="currentColor"/>
          <rect x="7.5" y="13" width="9" height="5.5" rx="1.2" fill="${SHADE}"/><path d="M9.5 15.2h5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
    // Battle zone: a dashed ring round a dot.
    zone: `<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="4 2.6"/>
           <circle cx="12" cy="12" r="3.2" fill="currentColor"/>`,
    // An open book.
    book: `<path d="M2.5 5.5c3.4-.9 6.4-.5 9 1.3v13c-2.6-1.6-5.6-2-9-1.2zM21.5 5.5c-3.4-.9-6.4-.5-9 1.3v13c2.6-1.6 5.6-2 9-1.2z" fill="currentColor"/>`,
};

export type IconName = keyof typeof PATHS;

/** An inline icon element (inherits colour and font size). */
export function icon(name: IconName, className = ''): HTMLSpanElement {
    const el = document.createElement('span');
    el.className = `icon icon-${name}${className ? ' ' + className : ''}`;
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${PATHS[name]}</svg>`;
    return el;
}
