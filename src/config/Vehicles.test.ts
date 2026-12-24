import { afterEach, describe, expect, it } from 'vitest';
import { VehicleConfig } from '@/config/VehicleConfig';
import { activateVehicle, vehicleConfig, vehicleDef } from '@/config/Vehicles';
import { applyUpgrades } from '@/gameplay/career/Progression';

afterEach(() => {
    // These tests use the live configs; put the starter back with no upgrades.
    activateVehicle(vehicleConfig(vehicleDef('volga')));
    applyUpgrades({});
});

describe('vehicle definitions', () => {
    it('gives every vehicle a distinct, owned id and a model', () => {
        const starter = vehicleDef('volga');
        expect(starter.price).toBe(0);
        expect(vehicleDef('nonsense')).toBe(starter);
        expect(vehicleDef('ferrari').model.autoFit).toBe(true);
        expect(vehicleDef('rangerover').model.url).toContain('rangerover');
    });

    it('re-applies bought upgrades on top of the new vehicle’s stock values', () => {
        const volga = vehicleConfig(vehicleDef('volga'));
        activateVehicle(volga);
        applyUpgrades({ engine: 1, tank: 1 });
        expect(VehicleConfig.engine.peakTorque).toBeCloseTo(volga.engine.peakTorque * 1.09, 5);
        expect(VehicleConfig.fuel.capacity).toBeCloseTo(volga.fuel.capacity * 1.15, 5);

        // Switching vehicle re-snapshots the stock values, then applies the same levels again.
        const ferrari = vehicleConfig(vehicleDef('ferrari'));
        activateVehicle(ferrari);
        expect(VehicleConfig.engine.peakTorque).toBeCloseTo(ferrari.engine.peakTorque * 1.09, 5);
        expect(VehicleConfig.fuel.capacity).toBeCloseTo(ferrari.fuel.capacity * 1.15, 5);
    });

    it('keeps each vehicle’s handling tune separate from the others', () => {
        const ferrari = vehicleDef('ferrari');
        const rover = vehicleDef('rangerover');
        expect(ferrari.tune.mass).toBeLessThan(rover.tune.mass!);
        expect(ferrari.tune.fuel!.capacity).toBeLessThan(rover.tune.fuel!.capacity!);
        activateVehicle(vehicleConfig(ferrari));
        expect(VehicleConfig.name).toBe('Ferrari BR20');
        expect(VehicleConfig.model.url).toContain('ferrari');
    });
});
