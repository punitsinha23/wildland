import RAPIER from "@dimforge/rapier3d-compat";
import "@/ui/ui.css";
import "@fontsource/anton/latin-400.css";
import "@fontsource/oswald/latin-400.css";
import "@fontsource/oswald/latin-500.css";
import "@fontsource/oswald/latin-600.css";
import "@/ui/theme.css";
import "@/ui/hud.css";
import { App, type Assets } from "@/core/app/App";
import { installErrorLogging } from "@/core/ErrorLog";
import { initAnalytics } from "@/core/Analytics";
import { activateVehicle, vehicleConfig, vehicleDef } from "@/config/Vehicles";
import { loadProgress } from "@/gameplay/career/Progression";
import { loadVehicleModel } from "@/vehicle/VehicleModel";
import { AudioManager } from "@/audio/AudioManager";
import { loadVegetationAssets } from "@/world/VegetationAssets";
import { loadZombieAsset } from "@/gameplay/zombies/ZombieAsset";
import { ZOMBIE_TYPES } from "@/gameplay/zombies/ZombieManager";
import { loadProps } from "@/gameplay/props/Props";
import { GameplayConfig } from "@/config/GameplayConfig";
import { TESTING } from "@/config/Testing";
import { loadWorldPropModels } from "@/world/WorldPropAssets";

/**
 * Show the main menu right away and load everything heavy behind it, so by the time
 * the player clicks Play most of it is already in.
 */
function boot() {
    // Capture uncaught errors before anything heavy starts loading.
    installErrorLogging();
    initAnalytics();
    if (TESTING) showTestingBadge();
    const audio = new AudioManager();
    // Load only the vehicle the garage has equipped (GaragePlan.md §5.1).
    const def = vehicleDef(loadProgress().equipped);
    const vehicle = (async () => {
        try {
            const loaded = await loadVehicleModel(def);
            activateVehicle(vehicleConfig(def, loaded.measured));
            return loaded.model;
        } catch (err) {
            console.warn("Vehicle model failed to load, using placeholder:", err);
            activateVehicle(vehicleConfig(def));
            return undefined;
        }
    })();
    const assets: Promise<Assets> = Promise.all([
        RAPIER.init(),
        vehicle,
        audio.load().catch((err) => console.warn("Sound failed to load, continuing without it:", err)),
        loadVegetationAssets().catch((err) => {
            console.warn("Trees and rocks failed to load, continuing without them:", err);
            return undefined;
        }),
        // Each kind of zombie loads on its own: if one fails, the others still come.
        Promise.all(ZOMBIE_TYPES.map((t) => {
            const c = GameplayConfig.zombieTypes[t];
            return loadZombieAsset(c.model, c.texture, 'detail' in c ? c.detail : undefined, 'gore' in c ? c.gore : 1)
                .then((a) => [t, a] as const)
                .catch((err) => { console.warn(`Zombie "${t}" failed to load, continuing without it:`, err); return [t, undefined] as const; });
        })).then((list) => Object.fromEntries(list.filter(([, a]) => a)) as Assets["zombieAssets"]),
        loadProps().catch((err) => {
            console.warn("Houses, rifle and grenade models failed to load, continuing without them:", err);
            return undefined;
        }),
        loadWorldPropModels().catch((err) => {
            console.warn("Roadside and town props failed to load, continuing without them:", err);
            return undefined;
        }),
    ]).then(([, vehicleModel, , vegetationAssets, zombieAssets, props, environmentModels]) => ({
        vehicleModel, vehicleId: def.id, weaponId: loadProgress().equippedWeapon, vegetationAssets, zombieAssets, props, environmentModels,
    }));

    const app = new App(assets, audio);
    // Dev only: poke at the game from the browser console (window.app).
    if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
    if (import.meta.env.DEV && new URLSearchParams(location.search).has("badges")) void import("@/ui/BadgeTest").then((m) => m.showBadgeTest(app.badgePopup));
    if (import.meta.env.DEV) import("@/world/HousePlacement").then((m) => { (window as unknown as { __houses: unknown }).__houses = m.housesInCell; });
}

boot();

/** Testing mode (config/Testing.ts) is on: say so on screen, so it can't ship unnoticed. */
function showTestingBadge(): void {
    console.warn("[Wildlands] TESTING mode is ON: everything unlocked, separate save. Set TESTING = false in src/config/Testing.ts for production.");
    const badge = document.createElement("div");
    badge.className = "testing-badge";
    badge.textContent = "TESTING";
    badge.title = "Testing mode: everything unlocked, separate save (src/config/Testing.ts)";
    document.body.append(badge);
}
