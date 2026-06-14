import { Injectable, signal } from '@angular/core';

export interface ParkEntry { code: string; name: string; }

const STORAGE_DISABLED = 'disabled-parks';
const STORAGE_DRIVE    = 'max-drive-hours';

@Injectable({ providedIn: 'root' })
export class ParkFilterService {
  readonly allParks    = signal<ParkEntry[]>([]);
  readonly enabledParks = signal(new Set<string>());
  readonly maxDriveHours = signal(+(localStorage.getItem(STORAGE_DRIVE) ?? '6'));

  /** Call once after boundary data has been resolved to boot the service. */
  init(parks: ParkEntry[]): void {
    this.allParks.set(parks);
    const disabled = new Set<string>(
      JSON.parse(localStorage.getItem(STORAGE_DISABLED) ?? '[]'),
    );
    this.enabledParks.set(
      new Set(parks.map(p => p.code).filter(c => !disabled.has(c))),
    );
  }

  togglePark(code: string): void {
    const next = new Set(this.enabledParks());
    next.has(code) ? next.delete(code) : next.add(code);
    this.enabledParks.set(next);
    this.persistDisabled();
  }

  enableAll(): void {
    this.enabledParks.set(new Set(this.allParks().map(p => p.code)));
    this.persistDisabled();
  }

  disableAll(): void {
    this.enabledParks.set(new Set());
    this.persistDisabled();
  }

  setMaxDriveHours(hours: number): void {
    this.maxDriveHours.set(hours);
    localStorage.setItem(STORAGE_DRIVE, String(hours));
  }

  /**
   * `seki` is the NPS combined visitor-center code for Sequoia + Kings Canyon,
   * which the boundary file lists as separate SEQU / KICA entries.
   */
  isEffectivelyEnabled(code: string): boolean {
    if (code === 'seki') {
      return this.enabledParks().has('sequ') || this.enabledParks().has('kica');
    }
    return this.enabledParks().has(code);
  }

  /** Boundary-layer codes for MapLibre `match` expressions. */
  enabledList(): string[] {
    return [...this.enabledParks()];
  }

  /** Like `enabledList` but adds `seki` when either Sequoia or Kings Canyon is on. */
  enabledVcList(): string[] {
    const list = [...this.enabledParks()];
    if (this.enabledParks().has('sequ') || this.enabledParks().has('kica')) list.push('seki');
    return list;
  }

  private persistDisabled(): void {
    const disabled = this.allParks().map(p => p.code).filter(c => !this.enabledParks().has(c));
    localStorage.setItem(STORAGE_DISABLED, JSON.stringify(disabled));
  }
}
