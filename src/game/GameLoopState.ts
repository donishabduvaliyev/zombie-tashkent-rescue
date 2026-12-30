import {
  CRAFT_RECIPES,
  WEAPON_UNLOCK_COSTS,
  getUpgradeCost,
  getVehicleModifiers,
  type CraftId,
  type UpgradeKey,
  type UpgradeLevels,
  type VehicleModifiers,
  type WeaponId,
} from './UpgradeSystem';

const SAVE_KEY = 'tashkent_outbreak_save_v1';

export interface Supplies {
  scrap: number;
  medkits: number;
  fuelCans: number;
}

export interface AmmoPool {
  pistol: number;
  shotgun: number;
  rifle: number;
}

export interface LootPayload {
  scrap?: number;
  medkits?: number;
  fuelCans?: number;
  pistolAmmo?: number;
  shotgunAmmo?: number;
  rifleAmmo?: number;
}

export interface GameSaveData {
  carried: Supplies;
  banked: Supplies;
  ammo: AmmoPool;
  unlockedWeapons: Record<WeaponId, boolean>;
  upgrades: UpgradeLevels;
  karma: number;
  outlawKills: number;
  stats: {
    kills: number;
    headshots: number;
    runsCompleted: number;
    daysSurvived: number;
    civiliansRescued: number;
    civiliansKilled: number;
    shiftsCleared: number;
  };
}

function createDefaultSave(): GameSaveData {
  return {
    carried: { scrap: 0, medkits: 1, fuelCans: 1 },
    banked: { scrap: 20, medkits: 1, fuelCans: 1 },
    ammo: { pistol: 48, shotgun: 12, rifle: 60 },
    unlockedWeapons: { crowbar: true, pistol: true, shotgun: false, rifle: false },
    upgrades: { bullbar: 0, armor: 0, engine: 0, fuelTank: 0 },
    karma: 100,
    outlawKills: 0,
    stats: {
      kills: 0,
      headshots: 0,
      runsCompleted: 0,
      daysSurvived: 1,
      civiliansRescued: 0,
      civiliansKilled: 0,
      shiftsCleared: 0,
    },
  };
}

export class GameLoopState {
  public data: GameSaveData;
  public inSafeZone = false;

  constructor(loadStorage = true) {
    this.data = createDefaultSave();
    if (loadStorage) this.loadFromStorage();
  }

  public getVehicleModifiers(): VehicleModifiers {
    return getVehicleModifiers(this.data.upgrades);
  }

  public isOutlaw(): boolean {
    return this.data.outlawKills >= 3;
  }

  public getPriceMultiplier(): number {
    return this.isOutlaw() ? 1.5 : 1.0;
  }

  public getEffectiveUpgradeCost(key: UpgradeKey): number | null {
    const base = getUpgradeCost(key, this.data.upgrades[key]);
    if (base === null) return null;
    return Math.ceil(base * this.getPriceMultiplier());
  }

  public getEffectiveWeaponCost(id: 'shotgun' | 'rifle'): number {
    return Math.ceil(WEAPON_UNLOCK_COSTS[id].cost * this.getPriceMultiplier());
  }

  public getEffectiveCraftCost(id: CraftId): number {
    return Math.ceil(CRAFT_RECIPES[id].cost * this.getPriceMultiplier());
  }

  public getAvailableScrap(): number {
    return this.inSafeZone ? this.data.banked.scrap + this.data.carried.scrap : this.data.banked.scrap;
  }

  public addLoot(loot: LootPayload): void {
    this.data.carried.scrap += loot.scrap ?? 0;
    this.data.carried.medkits += loot.medkits ?? 0;
    this.data.carried.fuelCans += loot.fuelCans ?? 0;
    this.data.ammo.pistol += loot.pistolAmmo ?? 0;
    this.data.ammo.shotgun += loot.shotgunAmmo ?? 0;
    this.data.ammo.rifle += loot.rifleAmmo ?? 0;
    this.saveToStorage();
  }

  public recordKill(isHeadshot: boolean, scrapReward = 4): void {
    this.data.stats.kills += 1;
    if (isHeadshot) this.data.stats.headshots += 1;
    this.data.carried.scrap += scrapReward;
    this.saveToStorage();
  }

  public recordDaySurvived(): void {
    this.data.stats.daysSurvived += 1;
    this.saveToStorage();
  }

  public recordCivilianKill(): { fine: number; karmaLost: number; isOutlaw: boolean; outlawKills: number } {
    const targetFine = 50;
    const fromCarried = Math.min(this.data.carried.scrap, targetFine);
    this.data.carried.scrap -= fromCarried;
    const remain = targetFine - fromCarried;
    const fromBank = Math.min(this.data.banked.scrap, remain);
    this.data.banked.scrap -= fromBank;
    const fine = fromCarried + fromBank;

    const karmaLost = Math.min(this.data.karma, 35);
    this.data.karma = Math.max(0, this.data.karma - 35);
    this.data.outlawKills += 1;
    this.data.stats.civiliansKilled += 1;
    this.saveToStorage();
    return { fine, karmaLost, isOutlaw: this.isOutlaw(), outlawKills: this.data.outlawKills };
  }

  public recordCivilianRescue(count: number): {
    scrapReward: number;
    fuelCans: number;
    karmaGain: number;
    redeemedOutlaw: boolean;
  } {
    if (count <= 0) {
      return { scrapReward: 0, fuelCans: 0, karmaGain: 0, redeemedOutlaw: false };
    }
    const scrapReward = count * 45;
    const fuelCans = count;
    const karmaGain = count * 25;
    const redeemedOutlaw = this.isOutlaw();

    this.data.banked.scrap += scrapReward;
    this.data.banked.fuelCans += fuelCans;
    this.data.karma = Math.min(200, this.data.karma + karmaGain);
    this.data.stats.civiliansRescued += count;
    if (this.data.outlawKills > 0) this.data.outlawKills = 0;
    this.saveToStorage();
    return { scrapReward, fuelCans, karmaGain, redeemedOutlaw };
  }

  public grantShiftBonus(scrap: number, karma: number): void {
    this.data.banked.scrap += Math.max(0, scrap);
    this.data.ammo.pistol += 24;
    this.data.ammo.shotgun += 12;
    this.data.ammo.rifle += 30;
    this.data.karma = Math.min(200, this.data.karma + Math.max(0, karma));
    this.data.stats.shiftsCleared += 1;
    this.saveToStorage();
  }

  public applyLockdownPenalty(missedCount: number): number {
    const loss = Math.min(this.data.karma, Math.max(0, missedCount) * 15);
    this.data.karma = Math.max(0, this.data.karma - loss);
    this.saveToStorage();
    return loss;
  }

  public recordPassengerLoss(count: number): number {
    const loss = Math.min(this.data.karma, Math.max(0, count) * 20);
    this.data.karma = Math.max(0, this.data.karma - loss);
    this.saveToStorage();
    return loss;
  }

  public enterSafeZone(): { bankedScrap: number; bankedMeds: number; bankedFuel: number } {
    this.inSafeZone = true;
    const bankedScrap = this.data.carried.scrap;
    const bankedMeds = this.data.carried.medkits;
    const bankedFuel = this.data.carried.fuelCans;

    if (bankedScrap > 0 || bankedMeds > 0 || bankedFuel > 0) {
      this.data.banked.scrap += bankedScrap;
      this.data.banked.medkits += bankedMeds;
      this.data.banked.fuelCans += bankedFuel;
      this.data.carried.scrap = 0;
      this.data.carried.medkits = 0;
      this.data.carried.fuelCans = 0;
      if (bankedScrap >= 10) {
        this.data.stats.runsCompleted += 1;
      }
      this.saveToStorage();
    }
    return { bankedScrap, bankedMeds, bankedFuel };
  }

  public leaveSafeZone(): void {
    this.inSafeZone = false;
  }

  public onPlayerDeath(): { lostScrap: number } {
    const lostScrap = Math.floor(this.data.carried.scrap * 0.5);
    const keepScrap = this.data.carried.scrap - lostScrap;
    this.data.banked.scrap += keepScrap;
    this.data.carried.scrap = 0;
    this.data.carried.medkits = Math.max(0, this.data.carried.medkits - 1);
    this.data.carried.fuelCans = Math.max(0, this.data.carried.fuelCans - 1);
    this.inSafeZone = true;
    this.saveToStorage();
    return { lostScrap };
  }

  private spendScrap(cost: number): boolean {
    if (this.inSafeZone) {
      const total = this.data.banked.scrap + this.data.carried.scrap;
      if (total < cost) return false;
      const fromBank = Math.min(this.data.banked.scrap, cost);
      this.data.banked.scrap -= fromBank;
      const remain = cost - fromBank;
      if (remain > 0) this.data.carried.scrap -= remain;
      return true;
    }
    if (this.data.banked.scrap < cost) return false;
    this.data.banked.scrap -= cost;
    return true;
  }

  public buyUpgrade(key: UpgradeKey): boolean {
    const cost = this.getEffectiveUpgradeCost(key);
    if (cost === null) return false;
    if (!this.spendScrap(cost)) return false;
    this.data.upgrades[key] += 1;
    this.saveToStorage();
    return true;
  }

  public unlockWeapon(id: 'shotgun' | 'rifle'): boolean {
    if (this.data.unlockedWeapons[id]) return false;
    const cost = this.getEffectiveWeaponCost(id);
    if (!this.spendScrap(cost)) return false;
    this.data.unlockedWeapons[id] = true;
    this.saveToStorage();
    return true;
  }

  public craftItem(id: CraftId): boolean {
    const cost = this.getEffectiveCraftCost(id);
    if (!this.spendScrap(cost)) return false;
    if (id === 'ammo_pack') {
      this.data.ammo.pistol += 24;
      this.data.ammo.shotgun += 12;
      this.data.ammo.rifle += 30;
    } else if (id === 'medkit') {
      this.data.banked.medkits += 1;
    } else if (id === 'fuel_can') {
      this.data.banked.fuelCans += 1;
    }
    this.saveToStorage();
    return true;
  }

  public consumeMedkit(): boolean {
    if (this.data.carried.medkits > 0) {
      this.data.carried.medkits -= 1;
      this.saveToStorage();
      return true;
    }
    if (this.data.banked.medkits > 0) {
      this.data.banked.medkits -= 1;
      this.saveToStorage();
      return true;
    }
    return false;
  }

  public consumeFuelCan(): boolean {
    if (this.data.carried.fuelCans > 0) {
      this.data.carried.fuelCans -= 1;
      this.saveToStorage();
      return true;
    }
    if (this.data.banked.fuelCans > 0) {
      this.data.banked.fuelCans -= 1;
      this.saveToStorage();
      return true;
    }
    return false;
  }

  public getTotalMedkits(): number {
    return this.data.carried.medkits + this.data.banked.medkits;
  }

  public getTotalFuelCans(): number {
    return this.data.carried.fuelCans + this.data.banked.fuelCans;
  }

  public serialize(): string {
    return JSON.stringify(this.data);
  }

  public deserialize(json: string): boolean {
    try {
      const parsed = JSON.parse(json) as Partial<GameSaveData>;
      const base = createDefaultSave();
      this.data = {
        carried: { ...base.carried, ...(parsed.carried ?? {}) },
        banked: { ...base.banked, ...(parsed.banked ?? {}) },
        ammo: { ...base.ammo, ...(parsed.ammo ?? {}) },
        unlockedWeapons: { ...base.unlockedWeapons, ...(parsed.unlockedWeapons ?? {}) },
        upgrades: { ...base.upgrades, ...(parsed.upgrades ?? {}) },
        karma: typeof parsed.karma === 'number' ? parsed.karma : base.karma,
        outlawKills: typeof parsed.outlawKills === 'number' ? parsed.outlawKills : base.outlawKills,
        stats: { ...base.stats, ...(parsed.stats ?? {}) },
      };
      return true;
    } catch {
      return false;
    }
  }

  public saveToStorage(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SAVE_KEY, this.serialize());
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  public loadFromStorage(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) this.deserialize(raw);
      }
    } catch {
      // Ignore storage errors
    }
  }

  public resetSave(): void {
    this.data = createDefaultSave();
    this.inSafeZone = true;
    this.saveToStorage();
  }
}
