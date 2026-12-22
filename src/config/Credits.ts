/**
 * Third-party assets used in the game. CC-BY assets MUST keep their credit (author + link +
 * licence). Where the author isn't known yet, `author` is null and the Credits screen says so:
 * fill it in from the asset's Sketchfab / Pixabay page.
 */
export interface Credit {
    what: string;
    title: string;
    author: string | null;
    url: string | null;
    licence: string;
}

export const Credits: Credit[] = [
    { what: 'Soldier (you)', title: 'Army Man', author: 'Darksider Crood', url: 'https://sketchfab.com/3d-models/army-man-01600c5a02ce4b13a7e2f02bfa70ef6a', licence: 'CC-BY-4.0 (given a skeleton and scaled down)' },
    { what: 'Starter car (Old Volga)', title: 'Old Car post-apocaluptic', author: 'KIFIR', url: 'https://sketchfab.com/3d-models/old-car-post-apocaluptic-2d9974c64d74454e9b3d8107fc715ea9', licence: 'CC-BY-4.0' },
    { what: 'First-person M4 and hands', title: 'M4 - FPS Weapon Animations Pack (v.1)', author: 'BarcodeGames', url: 'https://sketchfab.com/3d-models/m4-fps-weapon-animations-pack-v1-662fc74dda2646cfb48fc610705768ef', licence: 'CC-BY-4.0' },
    { what: 'Weapons found in the world', title: 'Weapons Pack (low poly)', author: null, url: null, licence: 'to confirm' },
    { what: 'First-person pistol and hands', title: 'animated pistol', author: 'DJMaesen', url: 'https://sketchfab.com/3d-models/animated-pistol-30d1b612b2334a8294b02692b8c10cf1', licence: 'CC-BY-4.0' },
    { what: 'First-person empty hands', title: 'First-Person Arm & Hand - Fingerless Gloves', author: 'Exactly', url: 'https://sketchfab.com/3d-models/first-person-arm-hand-fingerless-gloves-1db487dc4cda4c2e93e79e7989eb587d', licence: 'CC-BY-4.0' },
    { what: 'Zombie woman', title: '.fuse female zombie 1', author: 'Leonardo Carvalho', url: 'https://sketchfab.com/3d-models/fuse-female-zombie-1-98415df5d3124381a46ccef5c2e02b71', licence: 'CC-BY-4.0' },
    { what: 'Zombie attack', title: 'Zombie Hard Attack Animation', author: 'Leong Ji Fei', url: 'https://sketchfab.com/3d-models/zombie-hard-attack-animation-b7b7c4ed12c7456f9c5c7da8af4f4f6d', licence: 'CC-BY-4.0' },
    { what: 'Zombie man', title: 'Zombie Male AAA', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Crawling movement', title: 'Zombie Crawl', author: 'Beer Game Maker', url: 'https://sketchfab.com/3d-models/zombie-crawl-988d07afce1a4d7895efe9abee3c0f1b', licence: 'CC-BY-4.0' },
    { what: 'Zombie walk and falls', title: 'Zombie De Goma', author: 'julianmurcia245', url: 'https://sketchfab.com/3d-models/zombie-de-goma-d0da88595c6b47129170937d1e442733', licence: 'CC-BY-4.0' },
    { what: 'Houses', title: 'Low Poly House 1, 4, 5', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Cottage', title: 'Stylized Low Poly House', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'First-aid kit', title: 'First aid', author: 'Krystian', url: 'https://sketchfab.com/3d-models/first-aid-24ceded4bbe64dedbfdefeca8ce73141', licence: 'CC-BY-NC-4.0 (non-commercial only)' },
    { what: 'Rifle', title: 'Low Poly M4 Assault Rifle', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Grenade', title: 'Grenade Low Poly', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Zombie walk and falls', title: 'Zombie (rigged, animated)', author: null, url: null, licence: 'to confirm' },
    { what: 'Rocks, logs and grass', title: 'Low Poly Tree Pack', author: null, url: null, licence: 'to confirm' },
    { what: 'Trees', title: 'Low Poly Trees Free', author: 'Nicholas-3D', url: 'https://sketchfab.com/3d-models/low-poly-trees-free-6a2952e0ebdd41fa93cefda6ae0a4102', licence: 'CC-BY-4.0' },
    { what: 'Trees', title: 'Tree low poly lowpoly', author: '00amza', url: 'https://sketchfab.com/3d-models/tree-low-poly-lowpoly-73201f05280d48dcb10ed4ca362d69f8', licence: 'CC-BY-4.0' },
    { what: 'Truck', title: 'Jeep', author: null, url: null, licence: 'to confirm' },
    { what: 'Classic Muscle vehicle', title: 'Classic Muscle car', author: 'Lexyc16', url: 'https://sketchfab.com/3d-models/classic-muscle-car-641efc889e5f4543bae51d0922e6f4b3', licence: 'CC-BY-4.0' },
    { what: 'DCC Rally vehicle', title: 'dcc', author: 'amogusstrikesback2', url: 'https://sketchfab.com/3d-models/dcc-22990be5b8094288a07988e1ad1e2ba2', licence: 'CC-BY-4.0' },
    { what: 'Police Interceptor vehicle', title: 'Police car', author: 'Mateusz Woliński', url: 'https://sketchfab.com/3d-models/police-car-9166b13b6ae341f4bfc093edb71d74f4', licence: 'CC-BY-4.0' },
    { what: 'Ural truck', title: 'Ural Truck Diorama Low Poly', author: 'thcyrax', url: 'https://sketchfab.com/3d-models/ural-truck-diorama-low-poly-0f5af026e75248aaa7010990edbf677b', licence: 'CC-BY-4.0' },
    { what: 'Small-town buildings', title: 'Rural Buildings Set - Low Poly models', author: 'Daniel Zhabotinsky', url: 'https://sketchfab.com/3d-models/rural-buildings-set-low-poly-models-51ab7e74bac347a89725f1d22b928edf', licence: 'CC-BY-4.0' },
    { what: 'Suburb houses', title: 'Low_poly City v2', author: 'Riyan', url: 'https://sketchfab.com/3d-models/low-poly-city-v2-9c06dab22dfa4292b5d6390a5148dda4', licence: 'CC-BY-4.0' },
    { what: 'Day music', title: 'Rainy Day Lofi', author: 'kulakovka', url: null, licence: 'Pixabay Content License' },
    { what: 'Birds', title: 'Bird Chirping', author: 'loswin23', url: null, licence: 'Pixabay Content License' },
    { what: 'Wind', title: 'Wind 2', author: 'freesound_community', url: null, licence: 'Pixabay Content License' },
    { what: 'Lake water', title: 'Water Stream', author: 'u_g4b6tnje0y', url: null, licence: 'Pixabay Content License' },
    { what: 'Splashes', title: 'Water Splash', author: 'Universfield', url: null, licence: 'Pixabay Content License' },
    { what: 'Night music', title: 'Palladium Thriller', author: 'leberch', url: null, licence: 'Pixabay Content License' },
    { what: 'Night music', title: 'Thriller', author: 'nastelbom', url: null, licence: 'Pixabay Content License' },
    { what: 'Zombie groans', title: 'Zombie Sound 2', author: 'Dragon Studio', url: null, licence: 'Pixabay Content License' },
    { what: 'Zombie death', title: 'Monster Death Grunt', author: '666herohero', url: null, licence: 'Pixabay Content License' },
    { what: 'Walker voice', title: 'walker.mp3', author: null, url: null, licence: 'to confirm' },
    { what: 'Crawler voice', title: 'crawler.mp3', author: null, url: null, licence: 'to confirm' },
    { what: 'Zombie hit', title: 'HTF Flesh Impact 1', author: 'ragecore29', url: null, licence: 'Pixabay Content License' },
    { what: 'Crash', title: 'Hit Tree 03', author: 'u_xjrmmgxfru', url: null, licence: 'Pixabay Content License' },
    { what: 'Gunshots', title: 'Gun Shot', author: 'u_f09vejvoga', url: null, licence: 'Pixabay Content License' },
    { what: 'Pistol shot', title: 'Pistol Shot', author: 'mrfriends', url: null, licence: 'Pixabay Content License' },
    { what: 'M4 shots', title: 'M4 Assault Rifle Long Burst', author: 'freesound_community', url: null, licence: 'Pixabay Content License' },
    { what: 'AK-47 and AN-94 shots', title: 'Machin Gun AK47 Sound Effect 6', author: 'beetpro', url: null, licence: 'Pixabay Content License' },
    { what: 'SCAR-L shots', title: 'Machin Gun MGS2 Sound Effect 8', author: 'beetpro', url: null, licence: 'Pixabay Content License' },
    { what: 'M249 shots', title: 'Machin Gun MG34 Double Sound Effect 7', author: 'beetpro', url: null, licence: 'Pixabay Content License' },
    { what: 'G36 shots', title: 'Gun Fire', author: 'foisal72', url: null, licence: 'Pixabay Content License' },
    { what: 'M14 and M9 shots', title: 'Semi-automatic rifle/pistol shot', author: 'dev_guy', url: null, licence: 'Pixabay Content License' },
    { what: 'Groza shots', title: 'Machine Gun', author: 'dennish18', url: null, licence: 'Pixabay Content License' },
    { what: 'Sniper shots and bolt', title: 'Sniper Rifle', author: 'dennish18', url: null, licence: 'Pixabay Content License' },
    { what: 'Mini Uzi shots', title: 'Uzi Gun Firing', author: 'microsammy', url: null, licence: 'Pixabay Content License' },
    { what: 'Glock 18 shots', title: 'FN P90 Sound Effect 2', author: 'sovetsky_rastov72', url: null, licence: 'Pixabay Content License' },
    { what: 'Kar98k shot and bolt', title: 'Gewehr 98 Sound Effect', author: 'sovetsky_rastov72', url: null, licence: 'Pixabay Content License' },
    { what: 'Desert Eagle and revolver shots', title: 'Handgun Sound Effect', author: 'u_b6hqzcpu1z', url: null, licence: 'Pixabay Content License' },
    { what: 'Shotgun shots and pump', title: 'Sound Shotgun SFX', author: 'kave_msri', url: null, licence: 'Pixabay Content License' },
    { what: 'Footsteps', title: 'Walking', author: 'freesound_community', url: null, licence: 'Pixabay Content License' },
    { what: 'Footsteps on grass', title: 'Walking on Leaves', author: 'musicholder', url: null, licence: 'Pixabay Content License' },
    { what: 'Landing', title: 'Jump Landing', author: 'u_qqkrn9bn55', url: null, licence: 'Pixabay Content License' },
    { what: 'Cries of pain', title: 'Grunts (male death and pain)', author: 'thebardofblasphemy', url: 'https://opengameart.org/content/grunts-male-death-and-pain', licence: 'CC0' },
    { what: 'Breathing', title: 'Breathing Fast', author: 'hasin2004', url: null, licence: 'Pixabay Content License' },
    { what: 'Rain', title: 'Calming Rain', author: 'liecio', url: null, licence: 'Pixabay Content License' },
    { what: 'Thunder', title: 'Thunder Clap', author: 'u_q2hb2391vb', url: null, licence: 'Pixabay Content License' },
    { what: 'Menu clicks', title: 'Click Button', author: 'Universfield', url: null, licence: 'Pixabay Content License' },
];
