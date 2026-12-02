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
    { what: 'Crawler zombie', title: 'Zombie Crawl', author: 'Beer Game Maker', url: 'https://sketchfab.com/3d-models/zombie-crawl-988d07afce1a4d7895efe9abee3c0f1b', licence: 'CC-BY-4.0' },
    { what: 'Walker zombie', title: 'Zombie De Goma', author: 'julianmurcia245', url: 'https://sketchfab.com/3d-models/zombie-de-goma-d0da88595c6b47129170937d1e442733', licence: 'CC-BY-4.0' },
    { what: 'Houses', title: 'Low Poly House 1, 4, 5', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Cottage', title: 'Stylized Low Poly House', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Rifle', title: 'Low Poly M4 Assault Rifle', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Grenade', title: 'Grenade Low Poly', author: null, url: null, licence: 'Sketchfab (licence to confirm)' },
    { what: 'Runner zombie', title: 'Zombie (rigged, animated)', author: null, url: null, licence: 'to confirm' },
    { what: 'Trees and rocks', title: 'Low Poly Tree Pack', author: null, url: null, licence: 'to confirm' },
    { what: 'Truck', title: 'Jeep', author: null, url: null, licence: 'to confirm' },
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
    { what: 'Rain', title: 'Calming Rain', author: 'liecio', url: null, licence: 'Pixabay Content License' },
    { what: 'Thunder', title: 'Thunder Clap', author: 'u_q2hb2391vb', url: null, licence: 'Pixabay Content License' },
    { what: 'Menu clicks', title: 'Click Button', author: 'Universfield', url: null, licence: 'Pixabay Content License' },
];
