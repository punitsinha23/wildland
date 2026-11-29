import * as THREE from 'three';
import Stats from 'stats.js';
import { Time } from '@/core/Time';

export class Game {
    private renderer = new THREE.WebGLRenderer({antialias: false});
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(60, innerWidth/innerHeight, 0.1, 2000);
    private time = new Time();
    private stats = new Stats();
    private cube: THREE.Mesh;

    constructor(){
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        document.body.appendChild(this.renderer.domElement);
        document.body.append(this.stats.dom);

        this.scene.background = new THREE.Color(0x87b5e0);
        this.scene.add( new THREE.HemisphereLight(0xffffff, 0x445533, 1.5));
        this.cube = new THREE.Mesh(
            new THREE.BoxGeometry(1,1,1),
            new THREE.MeshStandardMaterial({color: 0xd2691e}), 
        );
        this.scene.add(this.cube);
        this.camera.position.set(0,1.5,4);
        this.camera.lookAt(0,0,0);

        addEventListener('resize', ()=> {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
        })
    }

    start(){
        this.renderer.setAnimationLoop(()=>this.frame());
    }

    private fixedUpdate(dt: number){
        this.cube.rotation.y += dt;
    }

    private frame(){
        this.stats.begin();
        const steps = this.time.tick();
        for (let i = 0; i < steps; i++) {
            this.fixedUpdate(this.time.fixedDt);
        }
        this.renderer.render(this.scene, this.camera);
        this.stats.end();
    }
}