import RAPIER from "@dimforge/rapier3d-compat";
import "@/ui/ui.css";
import { App, type Assets } from "@/core/App";
import { VehicleConfig } from "@/config/VehicleConfig";
import { loadVehicleModel } from "@/vehicle/VehicleModel";
import { AudioManager } from "@/audio/AudioManager";
import { loadVegetationAssets } from "@/world/VegetationAssets";

/**
 * Show the main menu right away and load everything heavy behind it, so by the time
 * the player clicks Play most of it is already in.
 */
function boot() {
    const audio = new AudioManager();
    const assets: Promise<Assets> = Promise.all([
        RAPIER.init(),
        loadVehicleModel(VehicleConfig).catch((err) => {
            console.warn("Vehicle model failed to load, using placeholder:", err);
            return undefined;
        }),
        audio.load().catch((err) => console.warn("Sound failed to load, continuing without it:", err)),
        loadVegetationAssets().catch((err) => {
            console.warn("Trees and rocks failed to load, continuing without them:", err);
            return undefined;
        }),
    ]).then(([, vehicleModel, , vegetationAssets]) => ({ vehicleModel, vegetationAssets }));

    const app = new App(assets, audio);
    // Dev only: poke at the game from the browser console (window.app).
    if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
}

boot();
