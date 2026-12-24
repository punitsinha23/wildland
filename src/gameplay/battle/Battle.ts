/**
 * Battle mode: everyone against everyone, one life each. Being wrecked (or leaving the match)
 * puts you out; when one player is left driving, they win. Every player keeps this same
 * book from the same messages, so whoever is host (it can change mid-match) can call the end.
 */
export const BattleConfig = {
    /** Coins for winning a battle (on top of the coins for each player wrecked). */
    winCoins: 100,
    /** Other players' name tags show only this close (m): no spotting anyone across the map. */
    tagRange: 35,
    /** Other players show on the compass and the map only this close (m). */
    radarRange: 120,
    /** Firing a gun or throwing a grenade gives you away: on the compass and map of everyone this close (m)… */
    shotRevealRange: 1000,
    /** …for this long (s) after the last shot. Hitting someone shows you to them wherever you are. */
    shotRevealSeconds: 6,
};

export class Battle {
    private alive: Set<number>;
    /** Players out so far, in the order they went out. */
    private out: number[] = [];
    private readonly size: number;

    /** `players`: everyone in the room when the battle started. */
    constructor(players: readonly number[]) {
        this.alive = new Set(players);
        this.size = this.alive.size;
    }

    /** Still driving. */
    isAlive(id: number): boolean { return this.alive.has(id); }
    get remaining(): number[] { return [...this.alive]; }

    /** `id` was wrecked, ran dry or left the match: they're out (once). */
    knockOut(id: number): void {
        if (!this.alive.delete(id)) return;
        this.out.push(id);
    }

    /** Over when at most one player is left (a battle that started with only one never ends). */
    get over(): boolean { return this.size >= 2 && this.alive.size <= 1; }

    /**
     * Final standings, winner first: whoever is still driving, then the others by how long
     * they lasted. If the last ones went out together, the very last to go wins.
     */
    standings(): number[] {
        return [...this.alive, ...[...this.out].reverse()];
    }
}
