import GUI from 'lil-gui';
import Stats from 'stats.js';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FollowCamera } from '@/camera/FollowCamera';

/** FPS meter, live tuning panel and a small readout of the car state. */
export class Debug {
    readonly gui = new GUI({ title: 'Tuning' });
    private stats = new Stats();
    private readout = document.createElement('div');

    private visible = true;

    constructor() {
        document.body.appendChild(this.stats.dom);
        this.stats.dom.style.zIndex = '5';
        this.stats.dom.style.top = '96px'; // below the HUD's fuel and health bars
        Object.assign(this.readout.style, {
            position: 'fixed', left: '8px', bottom: '8px', padding: '6px 10px',
            font: '12px/1.5 ui-monospace, monospace', color: '#fff',
            background: 'rgba(0,0,0,0.45)', borderRadius: '4px', whiteSpace: 'pre', pointerEvents: 'none',
        });
        document.body.appendChild(this.readout);
    }

    addVehicle(cfg: VehicleConfigType): void {
        const g = this.gui;
        const sus = g.addFolder('Suspension');
        sus.add(cfg.suspension, 'restLength', 0.1, 1, 0.01);
        sus.add(cfg.suspension, 'stiffness', 5000, 120000, 500);
        sus.add(cfg.suspension, 'damping', 0, 15000, 100);

        sus.add(cfg.antiRoll, 'front', 0, 60000, 500).name('antiRoll front');
        sus.add(cfg.antiRoll, 'rear', 0, 60000, 500).name('antiRoll rear');

        const eng = g.addFolder('Engine');
        eng.add(cfg.engine, 'peakTorque', 100, 1500, 10);
        eng.add(cfg.engine, 'finalDrive', 2, 7, 0.1);
        eng.add(cfg.engine, 'brakeForce', 2000, 40000, 500);
        eng.add(cfg.engine, 'frontBias', 0, 1, 0.05);
        eng.add(cfg.boost, 'force', 0, 20000, 100).name('boost force');
        eng.add(cfg.aero, 'drag', 0, 3, 0.05).name('aero drag');

        const tire = g.addFolder('Tires');
        tire.add(cfg.tire, 'grip', 0, 1, 0.01);
        tire.add(cfg.tire, 'friction', 0.2, 3, 0.05);
        tire.add(cfg.tire, 'handbrakeRearFriction', 0, 1, 0.05);
        tire.add(cfg.tire, 'forceLift', 0, 1, 0.05);

        const air = g.addFolder('Air / stability');
        air.add(cfg.air, 'downforce', 0, 5, 0.1);
        air.add(cfg.air, 'airAngularDamping', 0, 5, 0.1);
        air.add(cfg.air, 'pitchTorque', 0, 15000, 100);
        air.add(cfg.air, 'yawTorque', 0, 15000, 100);
        air.add(cfg, 'centerOfMassY', -1.2, 0.3, 0.05).name('centerOfMassY (respawn)');

        const steer = g.addFolder('Steering');
        steer.add(cfg.steering, 'maxAngle', 10, 50, 1);
        steer.add(cfg.steering, 'speedFalloff', 0, 0.2, 0.005);
        steer.add(cfg.controls, 'steerSpeed', 0.5, 10, 0.1);
        g.folders.forEach((f) => f.close());
    }

    addCamera(cam: FollowCamera): void {
        const f = this.gui.addFolder('Camera');
        f.add(cam.settings, 'distance', 3, 20, 0.1);
        f.add(cam.settings, 'height', 0.5, 10, 0.1);
        f.add(cam.settings, 'positionLag', 1, 20, 0.5);
        f.add(cam.settings, 'headingLag', 0.5, 10, 0.1);
        f.add(cam.settings, 'mouseSensitivity', 0.001, 0.02, 0.0005);
        f.add(cam.settings, 'recenterDelay', 0, 10, 0.5).name('recenterDelay (0 = off)');
        f.add(cam.settings.hoodOffset, 'y', 0.5, 3, 0.05).name('hood cam height');
        f.add(cam.settings.hoodOffset, 'z', -2, 3, 0.05).name('hood cam forward');
        f.add(cam.settings, 'hoodPitch', -0.3, 0.5, 0.01).name('hood cam tilt');
        f.close();
    }

    setReadout(text: string): void {
        if (this.visible) this.readout.textContent = text;
    }

    get isVisible(): boolean { return this.visible; }

    /** Show or hide the FPS meter, tuning panel and readout together. */
    setVisible(show: boolean): void {
        this.visible = show;
        const d = show ? '' : 'none';
        this.stats.dom.style.display = d;
        this.readout.style.display = d;
        this.gui.show(show);
    }

    begin(): void { this.stats.begin(); }
    end(): void { this.stats.end(); }
}
