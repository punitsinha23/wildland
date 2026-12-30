import type * as THREE from 'three';

/**
 * `on` behind the loading screen: things of which there are none yet are drawn all the same then, so their
 * shaders are built before the first one turns up (or the game would stand still for a moment).
 */
export const warming = { on: true };

/** Draw the first `count` of an instanced mesh. With none it's skipped: even nothing costs a draw call, and one for its shadow. */
export function showInstances(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0 || warming.on;
    if (!count) return;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
