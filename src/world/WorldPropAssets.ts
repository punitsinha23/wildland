import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Group } from 'three';

const files = ['wooden_fence_building_farm', 'electric_pole', 'wrecked_car', 'old_car_wreck', 'roadblock', 'concrete_roadblock'] as const;

/** Load the roadside and town set from public/models/environment. */
export async function loadWorldPropModels(): Promise<Record<string, Group>> {
    const loader = new GLTFLoader();
    const pairs = await Promise.all(files.map(async (name) => {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/environment/${name}.glb`);
        return [name, gltf.scene] as const;
    }));
    return Object.fromEntries(pairs);
}
