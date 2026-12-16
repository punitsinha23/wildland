/** Badges for what you manage in a run. Pictures: public/images/badges. */
export interface Badge { id: string; name: string; /** Zombies killed, or nights survived, in one run. */ kills?: number; nights?: number; /** Width ÷ height of the picture. */ shape: number }

export const Badges: readonly Badge[] = [
    { id: 'first-night', name: 'Survived the first night', nights: 1, shape: 3.28 },
    { id: 'kills-100', name: '100 zombies killed', kills: 100, shape: 0.94 },
    { id: 'kills-200', name: '200 zombies killed', kills: 200, shape: 1.5 },
    { id: 'kills-500', name: '500 zombies killed', kills: 500, shape: 1.49 },
    { id: 'kills-1000', name: '1000 zombies killed', kills: 1000, shape: 1.44 },
];

export const badgeImage = (id: string): string => `${import.meta.env.BASE_URL}images/badges/${id}.webp`;

/** Does a run (or the best of all of them) with these numbers have it? */
export function hasBadge(b: Badge, run: { kills: number; nights: number }): boolean {
    return run.kills >= (b.kills ?? 0) && run.nights >= (b.nights ?? 0);
}
