import type { VehicleId } from "@/config/VehicleIds";
import type { WeaponId } from "@/config/WeaponIds";
import { Garage } from "@/ui/Garage";
import { applyUpgrades, equipVehicleAndSave, equipWeaponAndSave, purchaseUpgrade, purchaseVehicle, purchaseWeapon, type Progress} from "@/gameplay/Progression";
import { weaponDef } from "@/config/WeaponDefs";
import type { UpgradeId } from "@/config/UpgradeConfig";
import { vehicleDef } from "@/config/Vehicles";



interface GarageManagerOptions{
    getProgress: () => Progress;
    setProgress: (p: Progress) => void;
    showVehicle: (id: VehicleId) => Promise<void>;
    showWeapon: (id: WeaponId) => void;
    onCoin: () => void;
}

export class GarageManager {
    private options: GarageManagerOptions;
    private garage: Garage;
   
    

   constructor(options: GarageManagerOptions) {
    this.options = options;

    this.garage = new Garage({
        buyUpgrade: (id) => this.buyUpgrade(id),
        buyVehicle: (id) => this.buyVehicle(id),
        equipVehicle: (id) => this.equipVehicle(id),
        buyWeapon: (id) => this.buyWeapon(id),
        equipWeapon: (id) => this.equipWeapon(id),
    });
}   

    private buyUpgrade(id: UpgradeId): void {
        const res = purchaseUpgrade(id);
        this.options.setProgress(res.progress);
        
        if(!res.ok){
            this.garage.setError("Could not save purchase - browser storage is blocked or full.");
            this.garage.render(res.progress);
            return;
        }
        this.garage.setError(null);

        if(!res.bought){
            this.garage.render(res.progress);
            return;
        }
        applyUpgrades(res.progress.upgrades);
        this.garage.render(res.progress);
        this.options.onCoin();


    }

    private async equipInWorld(id: VehicleId): Promise<void>{
        this.garage.setLoading(id, true);
        try{
            await this.options.showVehicle(id);
        }catch(err){
            console.warn('Could not load the vehicle model: ', err);
            this.garage.setError(`${vehicleDef(id).name} was bought, but its model could not be loaded. Try reloading.`);
        }finally{
            this.garage.setLoading(id, false);
            this.garage.render(this.options.getProgress());
        }
    }

    private buyVehicle(id: VehicleId): void { 
        const def = vehicleDef(id);
        const res = purchaseVehicle(id, def.price);
        this.options.setProgress(res.progress);

        if(!res.ok){
            this.garage.setError("Could not save purchase - browser storage is blocked or full.");
            this.garage.render(res.progress);
            return;
        }

        if(!res.bought){
            this.garage.render(res.progress);
            return;
        }

        this.garage.setError(null);
        this.garage.render(res.progress);
        this.options.onCoin();
        void this.equipInWorld(id);

    }

    private equipVehicle(id: VehicleId): void {
        const res = equipVehicleAndSave(id);
        this.options.setProgress(res.progress);
        
        if (!res.ok) {
          this.garage.setError('Could not save the vehicle choice — browser storage is blocked or full.');
          this.garage.render(res.progress);
          return;
        }
        this.garage.setError(null);
        this.garage.render(res.progress);
        if(res.equipped) void this.equipInWorld(id);

    }

    private buyWeapon(id: WeaponId): void {
        const res = purchaseWeapon(id, weaponDef(id).price);
        this.options.setProgress(res.progress);

        if (!res.ok) {
            this.garage.setError('Could not save purchase — browser storage is blocked or full.');
            this.garage.render(res.progress);
            return;
        }
        this.garage.render(res.progress);
        if (res.bought) {
            this.options.onCoin();
            this.options.showWeapon(id);
        }
    }

    private equipWeapon(id: WeaponId): void {
        const res = equipWeaponAndSave(id);
        this.options.setProgress(res.progress);

        if (!res.ok) {
            this.garage.setError('Could not save the weapon choice — browser storage is blocked or full.');
            this.garage.render(res.progress);
            return;
        }
        this.garage.render(res.progress);
        if (res.equipped) this.options.showWeapon(id);
    }
}