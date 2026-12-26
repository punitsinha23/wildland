import * as THREE from 'three';

/**
 * The flashlight's light: a wide warm pool on the ground from just in front of your feet, brightest where you
 * aim and melting into the dark with no edge. (A plain spotlight is an even disc, like a hole cut in a sheet.)
 * That goes for spotlights whose penumbra is 1 (only the flashlight's: the car's headlights keep their own look),
 * and is part of every lit material's shader, so nothing has to be rebuilt when it's switched on.
 */
const PLAIN = 'return smoothstep( coneCosine, penumbraCosine, angleCosine );';
if (!THREE.ShaderChunk.lights_pars_begin.includes(PLAIN)) throw new Error('three.js changed its spotlights: see TorchBeam');
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace(PLAIN, /* glsl */ `
	if ( penumbraCosine > 0.999999 ) {
		float rr = ( 1.0 - angleCosine ) / ( 1.0 - coneCosine ); // (0 in the middle … 1 at the edge) squared
		if ( rr >= 1.0 ) return 0.0;
		return ( 0.28 * exp( - rr * 16.0 ) + 0.54 * exp( - rr * 4.0 ) + 0.18 ) * ( 1.0 - smoothstep( 0.45, 1.0, rr ) );
	}
	${PLAIN}`);

export const TorchConfig = {
    colour: 0xffcb7d,
    /** How bright, how far (m), how wide (radians, half) and how fast it fades with distance. */
    intensity: 330, reach: 95, angle: 0.66, decay: 1.05,
    /** Held a little low (radians below where you look), so the ground on the way is lit too. */
    dip: 0.07,
    /** Things in the light throw shadows, up to this far (m); `pixels`: how sharp. */
    shadow: { far: 34, pixels: 1024 },
    /** Taking it off the belt, or putting it back (s). The light comes on at `on` of the way. */
    drawSeconds: 0.45, on: 0.7,
    /** The hand follows where you look this fast (per second), and sways this much (radians). */
    follow: 15, sway: 0.007,
    /** The beam you see in the air: length (m), half its width (radians), strength; and how much rain adds. */
    beam: { length: 13, angle: 0.2, strength: 0.16, rain: 3 },
};

/** The flashlight as a light: it throws shadows (see `shadow`), of near things only, so few have to be drawn for it. */
export function torchLight(): THREE.SpotLight {
    const c = TorchConfig, light = new THREE.SpotLight(c.colour, 0, c.reach, c.angle, 1, c.decay), s = light.shadow;
    s.mapSize.set(c.shadow.pixels, c.shadow.pixels);
    s.bias = -0.0006;
    s.normalBias = 0.03;
    s.radius = 2.5;
    s.needsUpdate = true; // drawn once at the start even if it's dark, so there is one
    s.camera.near = 0.45; // past the hand and the flashlight itself
    const update = s.updateMatrices.bind(s);
    s.updateMatrices = (l) => { // (it would reach as far as the light does)
        const reach = light.distance;
        light.distance = c.shadow.far;
        update(l);
        light.distance = reach;
    };
    return light;
}

/** The beam as you see it in the air (dust, damp), and the glare when it points at you. */
export class TorchBeam {
    readonly root = new THREE.Group();
    private cone: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    private glare: THREE.Sprite;

    constructor() {
        const { length, angle } = TorchConfig.beam, tan = Math.tan(angle);
        // Tip at the lens, along +Z, closed at the far end: every line of sight into it comes in through a front face.
        const geometry = new THREE.ConeGeometry(tan * length, length, 28, 1).translate(0, -length / 2, 0).rotateX(-Math.PI / 2);
        this.cone = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { uColour: { value: new THREE.Color(TorchConfig.colour) }, uStrength: { value: 0 }, uTime: { value: 0 }, uEye: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector4() } },
            vertexShader: /* glsl */ `
                varying vec3 vAt;
                void main() {
                    vAt = position;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                uniform vec3 uColour, uEye;
                uniform vec4 uUp; // height above the ground at a point of the beam: dot(uUp.xyz, p) + uUp.w
                uniform float uStrength, uTime;
                varying vec3 vAt;
                float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
                float noise(vec3 p) {
                    vec3 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                        mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
                }
                void main() {
                    // Walk along the line of sight through the beam, adding up the light it meets.
                    const int STEPS = 14;
                    vec3 way = normalize(vAt - uEye);
                    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                    float stride = 0.06, at = stride * jitter, sum = 0.0;
                    for (int i = 0; i < STEPS; i++) {
                        vec3 p = vAt + way * at;
                        float r = length(p.xy) / max(p.z * ${tan.toFixed(4)}, 0.001);
                        if (p.z <= 0.0 || p.z >= ${length.toFixed(1)} || r > 1.02 || dot(uUp.xyz, p) + uUp.w < 0.0) break;
                        float soft = 1.0 - r * r;
                        float dust = 0.55 + 0.9 * noise(p * 2.6 + vec3(0.13, -0.09, -0.22) * uTime);
                        sum += stride * soft * soft * dust * smoothstep(0.0, 0.35, p.z) * (1.0 - p.z / ${length.toFixed(1)}) / (0.25 + 0.16 * p.z * p.z);
                        stride *= 1.28;
                        at += stride;
                    }
                    gl_FragColor = vec4(uColour * sum * uStrength, 1.0);
                }`,
        }));
        this.cone.frustumCulled = false;
        this.cone.renderOrder = 6;
        this.glare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glareTexture(), color: TorchConfig.colour, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
        this.glare.renderOrder = 7;
        this.root.add(this.cone, this.glare);
        this.root.visible = false;
    }

    /** Per frame. `level` 0 … 1; `ground`: its height under the player; `inHand`: you see the flashlight itself (third person). */
    update(level: number, lens: THREE.Vector3, dir: THREE.Vector3, camera: THREE.Camera, ground: number, rain: number, time: number, inHand: boolean): void {
        this.root.visible = level > 0.01;
        if (!this.root.visible) return;
        const u = this.cone.material.uniforms, c = TorchConfig.beam;
        this.cone.position.copy(lens);
        this.cone.quaternion.setFromUnitVectors(FRONT, dir);
        this.cone.updateMatrixWorld();
        _eye.setFromMatrixPosition(camera.matrixWorld);
        u.uEye.value.copy(this.cone.worldToLocal(_v.copy(_eye)));
        _v.copy(UP).applyQuaternion(_q.copy(this.cone.quaternion).invert());
        u.uUp.value.set(_v.x, _v.y, _v.z, lens.y - ground);
        u.uTime.value = time;
        u.uStrength.value = c.strength * level * (1 + c.rain * rain) * (inHand ? 1 : 0.35);
        // Looking into the lens: it dazzles, more the straighter it points at you.
        const facing = Math.max(0, _v.copy(_eye).sub(lens).normalize().dot(dir));
        this.glare.visible = inHand;
        this.glare.position.copy(lens).addScaledVector(dir, 0.03);
        this.glare.scale.setScalar(0.22 + 1.5 * facing ** 5);
        this.glare.material.opacity = level * (0.3 + 0.7 * facing ** 2);
    }
}

/** A bright middle, a wide faint glow, and a few thin rays. */
function glareTexture(): THREE.CanvasTexture {
    const n = 128, c = document.createElement('canvas');
    c.width = c.height = n;
    const x = c.getContext('2d')!, img = x.createImageData(n, n);
    for (let i = 0; i < n * n; i++) {
        const dx = ((i % n) + 0.5) / n * 2 - 1, dy = (Math.floor(i / n) + 0.5) / n * 2 - 1, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
        const rays = (Math.abs(Math.cos(a * 3 + 0.4)) ** 24 + 0.6 * Math.abs(Math.cos(a * 4 + 1.3)) ** 30) * 0.22 * Math.exp(-r * 3.5);
        const v = Math.min(1, Math.exp(-r * r * 90) + 0.35 * Math.exp(-r * 6) + rays) * Math.max(0, 1 - r) ** 0.6;
        img.data.set([255, 255, 255, 255 * v], i * 4);
    }
    x.putImageData(img, 0, 0);
    return new THREE.CanvasTexture(c);
}

const FRONT = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _eye = new THREE.Vector3();
const _q = new THREE.Quaternion();
