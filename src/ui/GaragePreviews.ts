import * as THREE from 'three';
import type { WeaponDef } from '@/config/WeaponDefs';
import type { VehicleDef } from '@/config/Vehicles';
import { vehicleConfig } from '@/config/Vehicles';
import { loadWeaponModel, weaponMaterial } from '@/gameplay/WeaponModels';
import { loadProps, propMaterial } from '@/gameplay/Props';
import { loadVehicleModel } from '@/vehicle/VehicleModel';
import { generatedWheel, restWheelCentres, tyreOffsets } from '@/vehicle/GeneratedWheel';
import type { VehicleConfigType } from '@/config/VehicleConfig';

const WIDTH = 480;
const HEIGHT = 256;
// Bump when preview framing or generated geometry changes so hot-reloaded pages
// cannot keep displaying a thumbnail rendered with the previous setup.
const PREVIEW_REVISION = 3;
const vehicleImages = new Map<string, Promise<string | null>>();
const weaponImages = new Map<string, Promise<string | null>>();
let renderer: THREE.WebGLRenderer | null = null;
let propsPromise: ReturnType<typeof loadProps> | null = null;

function getRenderer(): THREE.WebGLRenderer {
    if (renderer) return renderer;
    const canvas = document.createElement('canvas');
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(1);
    renderer.setSize(WIDTH, HEIGHT, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x101612, 0);
    return renderer;
}

function renderObject(object: THREE.Object3D, vehicle = false): string | null {
    try {
        const r = getRenderer();
        const scene = new THREE.Scene();
        scene.add(new THREE.AmbientLight(0xffffff, 1.5));
        const key = new THREE.DirectionalLight(0xfff0d0, 2.4);
        key.position.set(4, 6, 5);
        key.castShadow = true;
        key.shadow.mapSize.set(768, 768);
        key.shadow.camera.near = 0.1;
        key.shadow.camera.far = 60;
        key.shadow.camera.left = -12;
        key.shadow.camera.right = 12;
        key.shadow.camera.top = 12;
        key.shadow.camera.bottom = -12;
        key.shadow.bias = -0.0001;
        scene.add(key);
        const fill = new THREE.DirectionalLight(0x8aa9c4, 1.2);
        fill.position.set(-5, 2, -4);
        scene.add(fill);

        const preview = object.clone(true);
        preview.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(preview);
        if (bounds.isEmpty()) return null;
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const largest = Math.max(size.x, size.y, size.z, 0.5);
        preview.position.sub(center);
        scene.add(preview);

        const floorGeometry = new THREE.PlaneGeometry(largest * 3, largest * 3).rotateX(-Math.PI / 2);
        const floor = new THREE.Mesh(floorGeometry, new THREE.ShadowMaterial({ opacity: 0.24 }));
        floor.position.y = -size.y / 2 - 0.025;
        floor.receiveShadow = true;
        scene.add(floor);

        const camera = new THREE.PerspectiveCamera(30, WIDTH / HEIGHT, 0.01, largest * 30);
        frameBox(camera, new THREE.Box3().setFromObject(preview), vehicle ? VEHICLE_VIEW : OBJECT_VIEW);
        r.render(scene, camera);
        const image = r.domElement.toDataURL('image/png');
        scene.remove(preview);
        scene.remove(floor);
        floorGeometry.dispose();
        return image;
    } catch (err) {
        console.warn('Could not render garage preview:', err);
        return null;
    }
}

export function vehiclePreview(def: VehicleDef): Promise<string | null> {
    const cacheKey = `${def.id}:${PREVIEW_REVISION}`;
    let image = vehicleImages.get(cacheKey);
    if (!image) {
        image = loadVehicleModel(def).then(({ model, measured }) => {
            const wheelPattern = new RegExp(vehicleConfig(def, measured).model.wheels, 'i');
            let hasModelWheels = false;
            model.traverse((o) => {
                if ((o as THREE.Mesh).isMesh && namedBy(o, wheelPattern)) hasModelWheels = true;
            });
            return renderObject(withWheels(model, vehicleConfig(def, measured), hasModelWheels), true);
        }).catch((err) => {
            console.warn(`Could not load ${def.name} preview:`, err);
            return null;
        });
        vehicleImages.set(cacheKey, image);
    }
    return image;
}

/**
 * The preview subject: the model plus, for assets with no wheel meshes (the Ural), the same
 * generated wheels the game draws, resting where the suspension holds them. They go next to the
 * model, not inside it: the model's holder is scaled to the vehicle's length.
 */
function withWheels(model: THREE.Group, config: VehicleConfigType, hasModelWheels: boolean): THREE.Object3D {
    if (hasModelWheels) return model;
    const root = new THREE.Group();
    root.add(model);
    for (const { centre, radius, isFront } of restWheelCentres(config)) {
        for (const dz of tyreOffsets(config, isFront)) {
            const wheel = generatedWheel(radius, config.wheel.width, config.model.rimColor);
            wheel.position.set(centre.x, centre.y, centre.z + dz);
            root.add(wheel);
        }
    }
    return root;
}

/** Camera directions: vehicles from front-left and a little above (they face +Z), props side-on. */
const VEHICLE_VIEW = new THREE.Vector3(1, 0.42, 1.25).normalize();
const OBJECT_VIEW = new THREE.Vector3(0.55, 0.35, 1).normalize();
/** Fraction of the image the subject may fill (leaves room for the shadow and the card's rounding). */
const FILL = 0.84;

/**
 * Point `camera` along `dir` at the box and pull it back until the box's corners fill FILL of
 * the frame, so every vehicle reads at the same size whatever its length or height.
 */
function frameBox(camera: THREE.PerspectiveCamera, box: THREE.Box3, dir: THREE.Vector3): void {
    const centre = box.getCenter(new THREE.Vector3());
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    let distance = box.getSize(new THREE.Vector3()).length() * 2;
    const p = new THREE.Vector3();
    for (let pass = 0; pass < 4; pass++) {
        camera.position.copy(centre).addScaledVector(dir, distance);
        camera.lookAt(centre);
        camera.updateMatrixWorld(true);
        camera.updateProjectionMatrix();
        let extent = 0;
        for (const c of corners) {
            p.copy(c).project(camera);
            extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y));
        }
        // Screen size scales ~1/distance: rescale towards the target and refine.
        distance *= extent / FILL;
    }
    camera.position.copy(centre).addScaledVector(dir, distance);
    camera.lookAt(centre);
    camera.near = Math.max(0.01, distance / 100);
    camera.far = distance * 10;
    camera.updateProjectionMatrix();
}

function namedBy(o: THREE.Object3D, pattern: RegExp): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (pattern.test(p.name)) return true;
    return false;
}

export function weaponPreview(def: WeaponDef): Promise<string | null> {
    let image = weaponImages.get(def.id);
    if (!image) {
        image = (def.model
            ? loadWeaponModel(def.model).then((model) => {
                const mesh = new THREE.Mesh(model.geometry, weaponMaterial);
                mesh.rotation.y = -0.25;
                return renderObject(mesh);
            })
            : (propsPromise ??= loadProps()).then((props) => renderObject(new THREE.Mesh(props.rifle.geometry, propMaterial))))
            .catch((err) => {
            console.warn(`Could not load ${def.name} preview:`, err);
            return null;
        });
        weaponImages.set(def.id, image);
    }
    return image;
}

