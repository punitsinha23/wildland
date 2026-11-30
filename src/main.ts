import RAPIER from "@dimforge/rapier3d-compat";
import { Game } from "@/core/Game";
import { VehicleConfig } from "@/config/VehicleConfig";
import { loadVehicleModel } from "@/vehicle/VehicleModel";
import { AudioManager } from "@/audio/AudioManager";
import { loadVegetationAssets } from "@/world/VegetationAssets";

async function boot() {
    const audio = new AudioManager();
    const [, model, , vegetation] = await Promise.all([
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
    ]);
    console.log("Rapier ready", RAPIER.version());
    const game = new Game(model, audio, vegetation);
    game.start();
    // Dev only: poke at the game from the browser console (window.game).
    if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
}

boot().catch(console.error);
