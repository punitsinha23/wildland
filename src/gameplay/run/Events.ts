import type { PickupType } from '@/gameplay/pickups/PickupPlacement';

/** Everything that happens in a run that more than one system cares about (HUD, sound, later the network). */
export interface GameEvents {
    /** `stored`: went into the inventory instead of being used. */
    pickup: { type: PickupType; id: string; amount: number; stored: boolean };
    /** An item from the inventory was used (`auto`: as a last resort). */
    used: { type: PickupType; amount: number; auto: boolean };
    /** Health lost (0…1) and left: the car's, or (`player`) your own (`crash`: from the car hitting something). */
    damage: { amount: number; health: number; player?: boolean; crash?: boolean };
    fuelEmpty: Record<string, never>;
    /** A zombie was run over (WORLD position). */
    zombieKilled: { x: number; z: number; total: number };
    coins: { amount: number; total: number };
    /** Dead, not in a battle: pay to come back (Game.revive), or not (Game.endRun / leave the match). */
    died: { reason: string };
    runOver: { reason: string };
    /** Multiplayer battle won by someone: standings winner first (`me`: this player), our prize. */
    battleOver: { standings: { id: number; name: string; color: string; me: boolean }[]; won: boolean; prize: number };
}

/** Tiny typed event bus. */
export class EventBus<E extends object> {
    private handlers: { [K in keyof E]?: ((payload: E[K]) => void)[] } = {};

    /** Subscribe; returns a function that unsubscribes. */
    on<K extends keyof E>(type: K, fn: (payload: E[K]) => void): () => void {
        const list = (this.handlers[type] ??= []);
        list.push(fn);
        return () => { list.splice(list.indexOf(fn), 1); };
    }

    emit<K extends keyof E>(type: K, payload: E[K]): void {
        this.handlers[type]?.forEach((fn) => fn(payload));
    }
}
