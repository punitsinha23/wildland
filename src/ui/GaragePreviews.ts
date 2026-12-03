import * as THREE from 'three';
import type { WeaponDef } from '@/config/WeaponDefs';
import type { VehicleDef } from '@/config/Vehicles';
import { vehicleConfig } from '@/config/Vehicles';
import { loadWeaponModel, weaponMaterial } from '@/gameplay/WeaponModels';
import { loadProps, propMaterial } from '@/gameplay/Props';
import { loadVehicleModel } from '@/vehicle/VehicleModel';

const WIDTH = 480;
const HEIGHT = 256;
// Bump when preview framing or generated geometry changes so hot-reloaded pages
// cannot keep displaying a thumbnail rendered with the previous setup.
const PREVIEW_REVISION = 2;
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

function renderObject(object: THREE.Object3D, vehicleId?: string): string | null {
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

        const camera = new THREE.PerspectiveCamera(32, WIDTH / HEIGHT, 0.01, largest * 30);
        if (vehicleId === 'ural') camera.position.set(largest * 1.0, largest * 0.42, largest * 0.78);
        else camera.position.set(largest * 1.05, largest * 0.7, largest * 1.9);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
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
            if (!hasModelWheels) addPreviewWheels(model, vehicleConfig(def, measured));
            return renderObject(model, def.id);
        }).catch((err) => {
            console.warn(`Could not load ${def.name} preview:`, err);
            return null;
        });
        vehicleImages.set(cacheKey, image);
    }
    return image;
}

/** Add a static wheel set to previews for assets that contain no wheel meshes (such as Ural). */
function addPreviewWheels(model: THREE.Group, config: ReturnType<typeof vehicleConfig>): void {
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x191919, roughness: 0.92 });
    const hubMaterial = new THREE.MeshStandardMaterial({ color: 0x777b7d, roughness: 0.42, metalness: 0.65 });
    const { wheel } = config;
    for (const [x, y, z, radius] of [
        [wheel.x, wheel.frontY, wheel.frontZ, wheel.radiusFront],
        [-wheel.x, wheel.frontY, wheel.frontZ, wheel.radiusFront],
        [wheel.x, wheel.rearY, wheel.rearZ, wheel.radiusRear],
        [-wheel.x, wheel.rearY, wheel.rearZ, wheel.radiusRear],
    ]) {
        const tire = new THREE.Mesh(
            new THREE.CylinderGeometry(radius, radius, wheel.width, 24).rotateZ(Math.PI / 2),
            tireMaterial,
        );
        tire.position.set(x, y, z);
        tire.castShadow = true;
        tire.receiveShadow = true;
        const hub = new THREE.Mesh(
            new THREE.CylinderGeometry(radius * 0.42, radius * 0.42, wheel.width * 1.04, 16).rotateZ(Math.PI / 2),
            hubMaterial,
        );
        hub.position.set(x, y, z);
        model.add(tire, hub);
    }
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

