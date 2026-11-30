import * as THREE from 'three';
import { Sky as ThreeSky } from 'three/addons/objects/Sky.js';

/** Sky dome, sun light (with a shadow box that follows the car), ambient light and fog. */
export class Sky {
    readonly sun: THREE.DirectionalLight;
    private sky = new ThreeSky();
    private sunDirection = new THREE.Vector3();
    private scene: THREE.Scene;

    constructor(scene: THREE.Scene) {
        this.scene = scene;
        this.sun = new THREE.DirectionalLight(0xfff1dd, 3);
        this.setup();
    }

    private setup() {
        this.sky.scale.setScalar(1000);

        const uniforms = this.sky.material.uniforms;

        uniforms['turbidity'].value = 8;
        uniforms['rayleigh'].value = 2;
        uniforms['mieCoefficient'].value = 0.005;
        uniforms['mieDirectionalG'].value = 0.8;

        const phi = THREE.MathUtils.degToRad(60);
        const theta = THREE.MathUtils.degToRad(180);

        this.sunDirection.setFromSphericalCoords(1, phi, theta);

        uniforms['sunPosition'].value.copy(this.sunDirection);

        this.scene.add(this.sky);

        // Sun: same direction as the sky's sun so shadows match what you see.
        const s = this.sun.shadow;
        this.sun.castShadow = true;
        s.mapSize.set(1024, 1024);
        s.camera.left = -60;
        s.camera.right = 60;
        s.camera.top = 60;
        s.camera.bottom = -60;
        s.camera.near = 1;
        s.camera.far = 400;
        s.bias = -0.0005;
        s.normalBias = 0.05;
        this.scene.add(this.sun, this.sun.target);

        this.scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x5a4a32, 0.8));

        // Fog colour ≈ sky horizon so the terrain edge melts into the sky.
        this.scene.fog = new THREE.FogExp2(0xc3d3e0, 0.0022);
    }

    /**
     * Fog that is ~95% thick just before the edge of the loaded world, so chunks
     * appear out of the haze instead of popping in.
     */
    setViewDistance(metres: number) {
        const fog = this.scene.fog as THREE.FogExp2;
        fog.density = 1.75 / (metres * 0.92);
    }

    /** Keep the small, sharp shadow box centred on what the player is looking at. */
    follow(target: THREE.Vector3) {
        this.sun.target.position.copy(target);
        this.sun.position.copy(target).addScaledVector(this.sunDirection, 150);
    }

    centerOn(cameraPosition: THREE.Vector3) {
    this.sky.position.copy(cameraPosition);
    }
}
