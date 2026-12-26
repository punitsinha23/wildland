import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** The flashlight the soldier carries in his left hand: its model and how big it is. */
export const FlashlightConfig = {
    model: 'models/props/flashlight.glb',
    /** Tail to lens (m). */
    length: 0.24,
    /** Where the hand holds it, from the tail (0) to the lens (1). */
    grip: 0.36,
};

/**
 * One flashlight: the model in its own frame (the hand's grip at the origin, the beam along +Z, the
 * switch on top), and its lens, which glows when it's on.
 */
export interface Flashlight {
    object: THREE.Group;
    /** The middle of the lens, in the flashlight's own frame. */
    lens: THREE.Vector3;
    setOn(on: boolean): void;
}

let model: Promise<THREE.Group> | null = null;

/**
 * The model, downloaded once and set up: centred on the grip, beam along +Z, `length` long.
 * It was made with the lens towards −Z and the switch up, in centimetres, off to one side.
 */
function loadModel(): Promise<THREE.Group> {
    model ??= new GLTFLoader().loadAsync(import.meta.env.BASE_URL + FlashlightConfig.model).then((gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
        const s = FlashlightConfig.length / size.z;
        const grip = box.max.z - size.z * FlashlightConfig.grip; // the lens is at min z, the tail at max z
        const inner = new THREE.Group();
        inner.add(scene);
        scene.position.set(-mid.x, -mid.y, -grip);
        const outer = new THREE.Group();
        outer.add(inner);
        inner.rotation.y = Math.PI; // lens to +Z
        inner.scale.setScalar(s);
        outer.userData.lensZ = (grip - box.min.z) * s;
        outer.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.castShadow = true;
            const m = mesh.material as THREE.MeshStandardMaterial;
            // All black and shiny as it comes: dark, matt aluminium instead (it mirrored the sky, like a grey ball).
            if (m.color && m.color.getHex() === 0x000000) { m.color.setRGB(0.045, 0.047, 0.05); m.roughness = 0.72; m.metalness = 0.15; }
        });
        return outer;
    });
    model.catch(() => { model = null; });
    return model;
}

/** A flashlight of one's own (each carrier needs its own copy: they're on and off on their own). */
export async function makeFlashlight(): Promise<Flashlight> {
    const object = (await loadModel()).clone(true);
    const lensZ = object.userData.lensZ as number;
    // The glowing parts (bulb, reflector, glass) get materials of their own, to light up.
    const glowing: THREE.MeshStandardMaterial[] = [];
    object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = m;
        if (!m.emissive) return;
        if (/^(light_blub|glass|Sphere|Disc_Mat5)/.test(mesh.name)) {
            m.emissive.setRGB(1, 0.93, 0.78);
            glowing.push(m);
        } else {
            m.emissive.setRGB(0, 0, 0); // the body came faintly glowing
            if (m.color.r + m.color.g + m.color.b > 0.9) m.color.multiplyScalar(0.3); // and its head nearly white
        }
    });
    // A bright disc over the lens, so it reads as lit even from the side.
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.058, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.45, 1.2), toneMapped: false }));
    disc.position.z = lensZ + 0.002;
    object.add(disc);
    const flashlight: Flashlight = {
        object,
        lens: new THREE.Vector3(0, 0, lensZ),
        setOn(on: boolean) {
            for (const m of glowing) m.emissiveIntensity = on ? 2.5 : 0;
            disc.visible = on;
        },
    };
    flashlight.setOn(false);
    return flashlight;
}
