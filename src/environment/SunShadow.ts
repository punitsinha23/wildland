import * as THREE from 'three';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';

/** What three keeps per cascade but doesn't put in its types. */
interface Internals {
    _cameras: THREE.OrthographicCamera[];
    _matrices: THREE.Matrix4[];
    _frustums: THREE.Frustum[];
    _viewports: THREE.Vector4[];
    /** Goes to the shader as sunShadowCascade: here (normal bias in metres, softness in texels, –, –). */
    _cascadeData: THREE.Vector4[];
    _updateMatrix(camera: THREE.Camera, matrix: THREE.Matrix4, frustum: THREE.Frustum, viewport: THREE.Vector4): void;
}

/** How far the light's camera stands back from the middle (m), and how deep it sees. */
const BACK = 250, DEPTH = 550;

/** Half the width of the near and the far shadow box (m), by shadow map size. */
export function shadowReach(size: number): [near: number, far: number] {
    return size >= 2048 ? [22, 130] : size >= 1024 ? [18, 80] : [14, 60];
}

/**
 * Sun shadows in two cascades: a small, sharp box round the player and a big, coarser one that
 * reaches down the street, fading out at its edge.
 *
 * three's own SunLightShadow fits its cascades to what the camera sees, so they'd have to be redrawn
 * whenever the camera turns. These boxes stay centred on the player instead: turning costs nothing,
 * and the shadows can be redrawn every other frame (see Sky.follow). The shader picks the cascade by
 * whether a point is inside the near box, not by its distance from the camera (`patchSunShadow`).
 */
export class SunShadow extends SunLightShadow {
    /** The middle of both boxes. */
    readonly centre = new THREE.Vector3();
    private reach = shadowReach(1024);

    constructor() {
        super();
        this.bias = -0.0003;
    }

    setSize(size: number): void {
        this.mapSize.set(size, size); // per cascade: the map is twice as wide
        this.reach = shadowReach(size);
    }

    override updateMatrices(light: THREE.Light): void {
        const it = this as unknown as Internals;
        const inset = 4 / this.mapSize.x; // blurring never reads across into the other cascade's half
        const size = this.mapSize.x * (1 - 2 * inset);
        _dir.setFromMatrixPosition(light.matrixWorld).normalize();
        _turn.lookAt(_dir, _zero, Math.abs(_dir.y) > 0.99 ? _z : _y);
        _back.copy(_turn).transpose();
        this.reach.forEach((half, i) => {
            const texel = (2 * half) / size;
            it._viewports[i].set(i + inset, inset, 1 - 2 * inset, 1 - 2 * inset);
            it._cascadeData[i].set(0.02 + texel * 0.8, i === 0 ? 1.6 : 1, 0, 0);
            // Move in whole texels, or the shadows' edges would crawl as the player moves.
            _at.copy(this.centre).applyMatrix4(_back);
            _at.x = Math.round(_at.x / texel) * texel;
            _at.y = Math.round(_at.y / texel) * texel;
            _at.z += BACK;
            const cam = it._cameras[i];
            cam.position.copy(_at.applyMatrix4(_turn));
            cam.quaternion.setFromRotationMatrix(_turn);
            cam.left = cam.bottom = -half;
            cam.right = cam.top = half;
            cam.near = 1;
            cam.far = DEPTH;
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld();
            it._updateMatrix(cam, it._matrices[i], it._frustums[i], it._viewports[i]);
        });
    }
}

const _dir = new THREE.Vector3(), _at = new THREE.Vector3(), _zero = new THREE.Vector3();
const _y = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1);
const _turn = new THREE.Matrix4(), _back = new THREE.Matrix4();

const FROM = 'vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz';
const TO = 'return shadow;';

/** three's shadow shader chunk with the body of getSunShadow swapped for ours. Throws if three changed it. */
export function patchSunShadow(chunk: string): string {
    const from = chunk.indexOf(FROM), to = chunk.indexOf(TO, from);
    if (from < 0 || to < 0) throw new Error('SunShadow: three.js changed getSunShadow; update patchSunShadow');
    return chunk.slice(0, from) + /* glsl */ `
            float shadow = 1.0;
            int first = shadowIndex * SUN_LIGHT_CASCADES;
            vec4 nearBox = sunShadowCascade[ first ], farBox = sunShadowCascade[ first + 1 ];
            // Where the point is in each box: 0 in the middle, 1 at the edge. (The boxes sit side by side in the map.)
            vec4 a = sunShadowMatrix[ first ] * vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * nearBox.x, 1.0 );
            vec2 qa = abs( vec2( a.x * 4.0 - 1.0, a.y * 2.0 - 1.0 ) );
            float ea = max( qa.x, qa.y );
            if ( ea > 0.85 ) {
                vec4 b = sunShadowMatrix[ first + 1 ] * vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * farBox.x, 1.0 );
                vec2 qb = abs( vec2( b.x * 4.0 - 3.0, b.y * 2.0 - 1.0 ) );
                float eb = max( qb.x, qb.y );
                if ( eb < 0.98 ) shadow = mix( getShadow( shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity,
                    sunLightShadow.shadowBias, farBox.y, b ), 1.0, smoothstep( 0.8, 0.98, eb ) );
            }
            if ( ea < 0.98 ) shadow = mix( getShadow( shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity,
                sunLightShadow.shadowBias, nearBox.y, a ), shadow, smoothstep( 0.85, 0.98, ea ) );
            ` + chunk.slice(to);
}

// Before any material compiles. Only sun lights use this function.
THREE.ShaderChunk.shadowmap_pars_fragment = patchSunShadow(THREE.ShaderChunk.shadowmap_pars_fragment);
