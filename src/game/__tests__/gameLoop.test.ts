import { describe, expect, it } from 'vitest';
import { GameLoopState } from '../GameLoopState';

describe('GameLoopState & UpgradeSystem', () => {
  it('banks carried loot on Safe Zone entry and increments runsCompleted', () => {
    const state = new GameLoopState(false);
    state.addLoot({ scrap: 35, medkits: 1, fuelCans: 1, pistolAmmo: 12 });
    expect(state.data.carried.scrap).toBe(35);

    const res = state.enterSafeZone();
    expect(res.bankedScrap).toBe(35);
    expect(state.data.carried.scrap).toBe(0);
    expect(state.data.banked.scrap).toBe(55); // starter 20 + 35
    expect(state.data.stats.runsCompleted).toBe(1);
  });

  it('buys upgrades, unlocks weapons, crafts supplies, and scales vehicle modifiers', () => {
    const state = new GameLoopState(false);
    state.addLoot({ scrap: 200 });
    state.enterSafeZone();

    expect(state.buyUpgrade('bullbar')).toBe(true);
    expect(state.data.upgrades.bullbar).toBe(1);
    const mods = state.getVehicleModifiers();
    expect(mods.ramDamageMult).toBeGreaterThan(1.5);
    expect(mods.impactDamageReduction).toBeGreaterThan(0.4);

    expect(state.buyUpgrade('armor')).toBe(true);
    expect(state.getVehicleModifiers().maxHp).toBe(145);

    expect(state.unlockWeapon('shotgun')).toBe(true);
    expect(state.data.unlockedWeapons.shotgun).toBe(true);
    expect(state.unlockWeapon('shotgun')).toBe(false);

    const beforePistol = state.data.ammo.pistol;
    expect(state.craftItem('ammo_pack')).toBe(true);
    expect(state.data.ammo.pistol).toBe(beforePistol + 24);
  });

  it('applies 50% carried scrap death penalty without losing banked scrap or upgrades', () => {
    const state = new GameLoopState(false);
    state.addLoot({ scrap: 30 });
    state.enterSafeZone();
    state.buyUpgrade('bullbar'); // 30 scrap spent, 20 banked left
    state.leaveSafeZone();
    state.addLoot({ scrap: 40 });

    const { lostScrap } = state.onPlayerDeath();
    expect(lostScrap).toBe(20);
    expect(state.data.carried.scrap).toBe(0);
    expect(state.data.banked.scrap).toBe(40); // 20 kept + 20 rescued
    expect(state.data.upgrades.bullbar).toBe(1);
  });

  it('round-trips JSON serialization cleanly', () => {
    const a = new GameLoopState(false);
    a.recordKill(true, 6);
    a.enterSafeZone();
    a.buyUpgrade('engine');

    const b = new GameLoopState(false);
    expect(b.deserialize(a.serialize())).toBe(true);
    expect(b.data.stats.kills).toBe(1);
    expect(b.data.stats.headshots).toBe(1);
    expect(b.data.banked.scrap).toBe(a.data.banked.scrap);
  });

  it('penalizes civilian kills with scrap fine, karma drop, and Outlaw 1.5x markup at 3 kills', () => {
    const state = new GameLoopState(false);
    state.addLoot({ scrap: 200 });
    state.enterSafeZone(); // banked: 220

    const k1 = state.recordCivilianKill();
    expect(k1.fine).toBe(50);
    expect(state.data.banked.scrap).toBe(170);
    expect(state.data.karma).toBe(65);
    expect(state.isOutlaw()).toBe(false);

    state.leaveSafeZone();
    state.addLoot({ scrap: 30 }); // carried 30, banked 170
    const k2 = state.recordCivilianKill();
    expect(k2.fine).toBe(50);
    expect(state.data.carried.scrap).toBe(0);
    expect(state.data.banked.scrap).toBe(150);
    expect(state.isOutlaw()).toBe(false);

    const k3 = state.recordCivilianKill();
    expect(k3.isOutlaw).toBe(true);
    expect(state.isOutlaw()).toBe(true);
    expect(state.getPriceMultiplier()).toBe(1.5);
    expect(state.getEffectiveUpgradeCost('bullbar')).toBe(45); // 30 * 1.5
    expect(state.getEffectiveWeaponCost('shotgun')).toBe(60); // 40 * 1.5
    expect(state.getEffectiveCraftCost('medkit')).toBe(18); // 12 * 1.5
    expect(state.data.karma).toBe(0);
  });

  it('rewards civilian rescues and redeems Outlaw status', () => {
    const state = new GameLoopState(false);
    state.recordCivilianKill();
    state.recordCivilianKill();
    state.recordCivilianKill();
    expect(state.isOutlaw()).toBe(true);

    const rw = state.recordCivilianRescue(2);
    expect(rw.scrapReward).toBe(90);
    expect(rw.fuelCans).toBe(2);
    expect(rw.karmaGain).toBe(50);
    expect(rw.redeemedOutlaw).toBe(true);
    expect(state.isOutlaw()).toBe(false);
    expect(state.getPriceMultiplier()).toBe(1.0);
    expect(state.data.stats.civiliansRescued).toBe(2);
  });

  it('deserializes legacy saves lacking karma/outlawKills cleanly', () => {
    const legacy = JSON.stringify({
      carried: { scrap: 10, medkits: 1, fuelCans: 0 },
      banked: { scrap: 50, medkits: 1, fuelCans: 1 },
      stats: { kills: 5, headshots: 2, runsCompleted: 1, daysSurvived: 2 },
    });
    const state = new GameLoopState(false);
    expect(state.deserialize(legacy)).toBe(true);
    expect(state.data.karma).toBe(100);
    expect(state.data.outlawKills).toBe(0);
    expect(state.data.stats.civiliansRescued).toBe(0);
    expect(state.data.stats.civiliansKilled).toBe(0);
  });
});
