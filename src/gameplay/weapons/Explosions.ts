import * as THREE from 'three';

const POOL = 6;
const FIREBALL_TIME = 0.45;
const SMOKE_TIME = 1.8;
const RING_TIME = 0.4;

interface Boom {
    active: boolean;
    t: number;
    size: number;
    x: number; y: number; z: number;
    fire: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial>;
    smoke: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial>;
    ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
}

/**
 * Explosion visuals (crawler blasts, grenades): a fireball that swells and fades, dark
 * smoke that rises and spreads, a shock ring racing out over the ground, and one shared
 * light that flashes. A small fixed pool; the oldest is reused if more go off at once.
 * The gameplay side (kills, damage, gore) lives in Game. Positions are RENDER space.
 */
export class Explosions {
    private pool: Boom[] = [];
    private light = new THREE.PointLight(0xff9a40, 0, 40, 1.6);
    private flash = 0;

    constructor(scene: THREE.Scene) {
        const ball = new THREE.IcosahedronGeometry(1, 2);
        const ring = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2);
        for (let i = 0; i < POOL; i++) {
            const fire = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({
                color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
            }));
            const smoke = new THREE.Mesh(ball, new THREE.MeshStandardMaterial({
                color: 0x2b2522, roughness: 1, transparent: true, depthWrite: false,
            }));
            const shock = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({
                color: 0xffe0b0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
            }));
            for (const m of [fire, smoke, shock]) { m.visible = false; m.frustumCulled = false; scene.add(m); }
            fire.renderOrder = 3;
            this.pool.push({ active: false, t: 0, size: 1, x: 0, y: 0, z: 0, fire, smoke, ring: shock });
        }
        // Always in the scene, dark until something blows up: switching a light on or off rebuilds
        // the shaders of everything it could shine on, which froze the game at every first blast.
        scene.add(this.light);
    }

    /** Behind the loading screen: draw it all once, unseen, so its shaders are ready for the first blast. */
    warmUp(): void {
        const b = this.pool[0];
        for (const m of [b.fire, b.smoke, b.ring]) { m.visible = true; m.material.opacity = 0; }
    }

    /** Set one off at (x, y, z). `size` ~1 for a crawler or grenade. */
    spawn(x: number, y: number, z: number, size = 1): void {
        const b = this.pool.find((p) => !p.active) ?? this.pool.reduce((a, p) => (p.t > a.t ? p : a));
        Object.assign(b, { active: true, t: 0, size, x, y, z });
        this.light.position.set(x, y + 1.5, z);
        this.flash = 1;
    }

    update(dt: number): void {
        this.flash = Math.max(0, this.flash - dt * 4);
        this.light.intensity = 900 * this.flash * this.flash;
        for (const b of this.pool) {
            if (!b.active) { b.fire.visible = b.smoke.visible = b.ring.visible = false; continue; }
            b.t += dt;
            const s = b.size;
            // Fireball: swells fast, then cools from yellow-white to red and fades.
            const f = Math.min(1, b.t / FIREBALL_TIME);
            b.fire.visible = f < 1;
            b.fire.position.set(b.x, b.y + f * 0.8 * s, b.z);
            b.fire.scale.setScalar(s * (0.6 + 3.2 * (1 - (1 - f) * (1 - f))));
            b.fire.material.opacity = (1 - f) * 0.95;
            b.fire.material.color.setRGB(1, 0.75 - 0.45 * f, 0.35 - 0.3 * f);
            // Smoke: rises and spreads, slowly thinning.
            const k = Math.min(1, b.t / SMOKE_TIME);
            b.smoke.visible = k < 1;
            b.smoke.position.set(b.x, b.y + 0.5 + k * 3.5 * s, b.z);
            b.smoke.scale.setScalar(s * (1.2 + 2.8 * k));
            b.smoke.material.opacity = 0.55 * (1 - k) * Math.min(1, b.t * 6);
            // Shock ring on the ground.
            const r = Math.min(1, b.t / RING_TIME);
            b.ring.visible = r < 1;
            b.ring.position.set(b.x, b.y - 0.3, b.z);
            b.ring.scale.setScalar(s * (1 + 7 * r));
            b.ring.material.opacity = 0.6 * (1 - r);
            if (k >= 1) b.active = false;
        }
    }

    shift(dx: number, dz: number): void {
        for (const b of this.pool) { b.x -= dx; b.z -= dz; }
        this.light.position.x -= dx;
        this.light.position.z -= dz;
    }

    clear(): void {
        for (const b of this.pool) { b.active = false; b.fire.visible = b.smoke.visible = b.ring.visible = false; }
        this.flash = 0;
    }
}
