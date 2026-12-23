import { posthog } from '@/core/Analytics';

/** Central place for the game's product analytics events and property names. */
export const gameAnalytics = {
    track(event: string, properties: Record<string, unknown>): void {
        posthog.capture(event, properties);
    },
    gameStarted(properties: { difficulty: string; vehicle: string; weapon: string; multiplayer: boolean }): void {
        this.track('game_started', properties);
    },
    multiplayerWorldCreated(properties: { players: number }): void {
        this.track('multiplayer_world_created', properties);
    },
    respawnPurchased(properties: { coins_paid: number; multiplayer: boolean }): void {
        this.track('revive_purchased', properties);
        this.track('coins_spent_respawn', properties);
    },
    purchaseCompleted(properties: { purchase_type: 'upgrade' | 'vehicle' | 'weapon'; item_id: string; coin_cost: number }): void {
        this.track('purchase_completed', properties);
    },
    badgeEarned(properties: { badge_id: string; xp: number }): void {
        this.track('badge_earned', properties);
    },
    pickupCollected(properties: { item_type: string; amount: number; stored: boolean; multiplayer: boolean }): void {
        this.track('pickup_collected', properties);
    },
    itemUsed(properties: { item_type: string; amount: number; automatic: boolean; multiplayer: boolean }): void {
        this.track('item_used', properties);
    },
    fuelEmpty(properties: { multiplayer: boolean }): void {
        this.track('fuel_empty', properties);
    },
};
