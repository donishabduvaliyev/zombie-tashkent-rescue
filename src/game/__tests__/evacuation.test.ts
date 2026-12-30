import { describe, expect, it } from 'vitest';
import { EvacuationManager, getDurationForShift, getQuotaForShift } from '../EvacuationManager';
import { GameLoopState } from '../GameLoopState';

describe('EvacuationManager', () => {
  it('scales quota and timer duration across shifts with caps/floors', () => {
    expect(getQuotaForShift(1)).toBe(3);
    expect(getQuotaForShift(2)).toBe(4);
    expect(getQuotaForShift(5)).toBe(6);
    expect(getDurationForShift(1)).toBe(210);
    expect(getDurationForShift(2)).toBe(198);
    expect(getDurationForShift(10)).toBe(150);
  });

  it('clears Shift 1 on quota delivery and advances to Shift 2 upon leaving Safe Garage', () => {
    const evac = new EvacuationManager(1);
    expect(evac.recordDelivery(2).shiftCleared).toBe(false);
    expect(evac.getSnapshot().rescued).toBe(2);

    const res = evac.recordDelivery(1);
    expect(res.shiftCleared).toBe(true);
    expect(res.clearedShift).toBe(1);
    expect(res.scrapBonus).toBe(105);
    expect(evac.getSnapshot().state).toBe('cleared');

    const next = evac.onLeaveSafeGarage();
    expect(next.startedNewShift).toBe(true);
    expect(next.shift).toBe(2);
    expect(evac.getSnapshot().quota).toBe(4);
    expect(evac.getSnapshot().rescued).toBe(0);
    expect(evac.getSnapshot().state).toBe('active');
  });

  it('triggers lockdown on timer expiry and retries the same shift after reaching Safe Garage', () => {
    const evac = new EvacuationManager(2);
    evac.recordDelivery(1); // 1 of 4 rescued
    const tick = evac.update(250);
    expect(tick.expired).toBe(true);
    expect(tick.missedCount).toBe(3);
    expect(evac.getSnapshot().state).toBe('lockdown');

    expect(evac.onEnterSafeGarage().clearedLockdown).toBe(true);
    const retry = evac.onLeaveSafeGarage();
    expect(retry.startedNewShift).toBe(true);
    expect(retry.shift).toBe(2); // retries Shift 2
    expect(evac.getSnapshot().state).toBe('active');
  });

  it('applies lockdown penalty, passenger loss, and shift bonus on GameLoopState', () => {
    const gs = new GameLoopState(false);
    const kLock = gs.applyLockdownPenalty(2);
    expect(kLock).toBe(30);
    expect(gs.data.karma).toBe(70);

    const kPax = gs.recordPassengerLoss(1);
    expect(kPax).toBe(20);
    expect(gs.data.karma).toBe(50);

    const beforeScrap = gs.data.banked.scrap;
    gs.grantShiftBonus(105, 30);
    expect(gs.data.banked.scrap).toBe(beforeScrap + 105);
    expect(gs.data.karma).toBe(80);
    expect(gs.data.stats.shiftsCleared).toBe(1);
  });
});