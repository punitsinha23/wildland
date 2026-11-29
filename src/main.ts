import RAPIER from "@dimforge/rapier3d-compat";
import { Game } from "@/core/Game";

async function boot() {
    await RAPIER.init();
    console.log("Rapier ready", RAPIER.version());
    new Game().start();
}

boot().catch(console.error);
