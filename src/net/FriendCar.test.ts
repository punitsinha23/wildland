import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { VehicleConfig } from '@/config/VehicleConfig';
import { FriendBody } from '@/net/FriendBody';

const DT = 1 / 60;
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

/** One player's computer: their own car, and the other player's as it arrives over the network. */
function computer(x: number, z = 0, yaw = 0) {
    const physics = new PhysicsWorld(DT);
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(500, 1, 500).setTranslation(0, -1, 0));
    const mk = (cx: number) => new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3(cx, 1.2, z), () => 'dirt');
    const me = mk(x), friend = mk(x + 40);
    me.resetAt(x, 1.2, z, yaw);
    friend.makeKinematic();
    return { physics, me, friend, body: new FriendBody(friend), sent: [] as { p: THREE.Vector3; q: THREE.Quaternion }[] };
}

/** A laggy match at 20 fps (3 physics steps a frame). How high either car gets, and whether they're solid at the end. */
function match(second: [x: number, z: number, yaw: number], yields: boolean, seconds = 7) {
    const all = [computer(0), computer(...second)];
    let top = 0;
    for (let f = 0; f < seconds / DT; f++) {
        for (const c of all) c.sent.push({ p: c.me.position.clone(), q: c.me.quaternion.clone() });
        all.forEach((c, i) => {
            if (f % 3 === 0) {
                const { p, q } = all[1 - i].sent[Math.max(0, f - 20)]; // a third of a second late
                if (yields) c.body.moveTo(p, q, 0, 0, DT, f === 0, c.me);
                else c.friend.moveTo(p, q, 0, 0, DT, f === 0);
            }
            c.me.fixedUpdate(idle, DT);
            c.physics.step();
            c.me.postPhysics();
            c.me.render(1);
            top = Math.max(top, c.me.position.y);
        });
    }
    return { top, solid: all[0].body.solid };
}

describe('a friend\'s car and ours', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('(the old bug) two cars in one place threw each other into the air', () => {
        expect(match([0.5, 0.5, 1.2], false).top).toBeGreaterThan(2.5);
    }, 20_000);

    it('in one place they pass through each other and stay on the ground', () => {
        const r = match([0.5, 0.5, 1.2], true);
        expect(r.top).toBeLessThan(1.4);
        expect(r.solid).toBe(false);
    }, 20_000);

    it('side by side they are solid', () => {
        const r = match([3, 0, 0], true);
        expect(r.top).toBeLessThan(1.4);
        expect(r.solid).toBe(true);
    }, 20_000);
});
