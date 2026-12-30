export type EvacuationState = 'active' | 'lockdown' | 'cleared';

export interface EvacuationSnapshot {
  shift: number;
  state: EvacuationState;
  rescued: number;
  quota: number;
  timeRemainingSec: number;
  timeFormatted: string;
  urgency: 'normal' | 'warn' | 'critical' | 'lockdown' | 'cleared';
}

export function getQuotaForShift(shift: number): number {
  return Math.min(6, 2 + Math.max(1, shift));
}

export function getDurationForShift(shift: number): number {
  return Math.max(150, 222 - Math.max(1, shift) * 12);
}

export function formatShiftTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export class EvacuationManager {
  private shift = 1;
  private state: EvacuationState = 'active';
  private rescued = 0;
  private quota = 3;
  private timeRemainingSec = 210;
  private advanceOnNextStart = false;

  constructor(initialShift = 1) {
    this.startShift(Math.max(1, initialShift));
  }

  private startShift(shiftNum: number): void {
    this.shift = Math.max(1, shiftNum);
    this.state = 'active';
    this.rescued = 0;
    this.quota = getQuotaForShift(this.shift);
    this.timeRemainingSec = getDurationForShift(this.shift);
    this.advanceOnNextStart = false;
  }

  public update(dt: number): { expired: boolean; missedCount: number } {
    if (this.state !== 'active') return { expired: false, missedCount: 0 };
    this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
    if (this.timeRemainingSec <= 0) {
      this.state = 'lockdown';
      this.advanceOnNextStart = false;
      return { expired: true, missedCount: Math.max(0, this.quota - this.rescued) };
    }
    return { expired: false, missedCount: 0 };
  }

  public recordDelivery(count: number): {
    shiftCleared: boolean;
    clearedShift: number;
    scrapBonus: number;
    karmaBonus: number;
  } {
    if (this.state !== 'active' || count <= 0) {
      return { shiftCleared: false, clearedShift: this.shift, scrapBonus: 0, karmaBonus: 0 };
    }
    this.rescued += count;
    if (this.rescued >= this.quota) {
      this.state = 'cleared';
      this.advanceOnNextStart = true;
      return {
        shiftCleared: true,
        clearedShift: this.shift,
        scrapBonus: 80 + this.shift * 25,
        karmaBonus: 30,
      };
    }
    return { shiftCleared: false, clearedShift: this.shift, scrapBonus: 0, karmaBonus: 0 };
  }

  public onEnterSafeGarage(): { clearedLockdown: boolean } {
    if (this.state === 'lockdown') {
      this.state = 'cleared';
      this.advanceOnNextStart = false; // Retry the same shift number after surviving lockdown
      return { clearedLockdown: true };
    }
    return { clearedLockdown: false };
  }

  public onLeaveSafeGarage(): { startedNewShift: boolean; shift: number } {
    if (this.state === 'cleared') {
      const next = this.advanceOnNextStart ? this.shift + 1 : this.shift;
      this.startShift(next);
      return { startedNewShift: true, shift: this.shift };
    }
    return { startedNewShift: false, shift: this.shift };
  }

  public reset(): void {
    this.startShift(1);
  }

  public getSnapshot(): EvacuationSnapshot {
    let urgency: EvacuationSnapshot['urgency'] = 'normal';
    if (this.state === 'lockdown') urgency = 'lockdown';
    else if (this.state === 'cleared') urgency = 'cleared';
    else if (this.timeRemainingSec <= 25) urgency = 'critical';
    else if (this.timeRemainingSec <= 60) urgency = 'warn';

    return {
      shift: this.shift,
      state: this.state,
      rescued: this.rescued,
      quota: this.quota,
      timeRemainingSec: this.timeRemainingSec,
      timeFormatted: formatShiftTime(this.timeRemainingSec),
      urgency,
    };
  }
}