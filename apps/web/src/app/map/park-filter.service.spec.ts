import { describe, beforeEach, it, expect } from 'vitest';
import { TestBed }            from '@angular/core/testing';
import { ParkFilterService }  from './park-filter.service';

const PARKS = [
  { code: 'yell', name: 'Yellowstone National Park' },
  { code: 'grca', name: 'Grand Canyon National Park' },
  { code: 'sequ', name: 'Sequoia National Park' },
  { code: 'kica', name: 'Kings Canyon National Park' },
];

describe('ParkFilterService', () => {
  let service: ParkFilterService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ParkFilterService);
    service.init(PARKS);
  });

  // ─── init ───────────────────────────────────────────────────────────────────

  it('enables all parks after init', () => {
    expect(service.enabledParks().size).toBe(4);
  });

  it('populates allParks signal', () => {
    expect(service.allParks()).toEqual(PARKS);
  });

  it('respects disabled-parks stored in localStorage', () => {
    localStorage.setItem('disabled-parks', JSON.stringify(['grca']));
    service.init(PARKS);
    expect(service.enabledParks().has('grca')).toBe(false);
    expect(service.enabledParks().has('yell')).toBe(true);
  });

  // ─── togglePark ─────────────────────────────────────────────────────────────

  it('togglePark disables an enabled park', () => {
    service.togglePark('yell');
    expect(service.enabledParks().has('yell')).toBe(false);
  });

  it('togglePark re-enables a disabled park', () => {
    service.togglePark('yell');
    service.togglePark('yell');
    expect(service.enabledParks().has('yell')).toBe(true);
  });

  it('togglePark persists the change to localStorage', () => {
    service.togglePark('yell');
    const stored = JSON.parse(localStorage.getItem('disabled-parks')!);
    expect(stored).toContain('yell');
  });

  // ─── enableAll / disableAll ──────────────────────────────────────────────────

  it('disableAll empties the enabled set', () => {
    service.disableAll();
    expect(service.enabledParks().size).toBe(0);
  });

  it('enableAll restores all parks', () => {
    service.disableAll();
    service.enableAll();
    expect(service.enabledParks().size).toBe(4);
  });

  it('enableAll clears the disabled-parks localStorage entry', () => {
    service.disableAll();
    service.enableAll();
    const stored = JSON.parse(localStorage.getItem('disabled-parks')!);
    expect(stored).toHaveLength(0);
  });

  // ─── maxDriveHours ───────────────────────────────────────────────────────────

  it('defaults maxDriveHours to 6', () => {
    expect(service.maxDriveHours()).toBe(6);
  });

  it('setMaxDriveHours updates the signal', () => {
    service.setMaxDriveHours(8);
    expect(service.maxDriveHours()).toBe(8);
  });

  it('setMaxDriveHours persists to localStorage', () => {
    service.setMaxDriveHours(8);
    expect(localStorage.getItem('max-drive-hours')).toBe('8');
  });

  it('reads maxDriveHours from localStorage on construction', () => {
    localStorage.setItem('max-drive-hours', '10');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const fresh = TestBed.inject(ParkFilterService);
    expect(fresh.maxDriveHours()).toBe(10);
  });

  // ─── isEffectivelyEnabled ────────────────────────────────────────────────────

  describe('isEffectivelyEnabled', () => {
    it('returns true for an enabled park', () => {
      expect(service.isEffectivelyEnabled('yell')).toBe(true);
    });

    it('returns false for a disabled park', () => {
      service.togglePark('yell');
      expect(service.isEffectivelyEnabled('yell')).toBe(false);
    });

    it('seki is enabled when sequ is enabled', () => {
      expect(service.isEffectivelyEnabled('seki')).toBe(true);
    });

    it('seki is enabled when kica is enabled but sequ is not', () => {
      service.togglePark('sequ');
      expect(service.isEffectivelyEnabled('seki')).toBe(true);
    });

    it('seki is disabled when both sequ and kica are disabled', () => {
      service.togglePark('sequ');
      service.togglePark('kica');
      expect(service.isEffectivelyEnabled('seki')).toBe(false);
    });
  });

  // ─── enabledVcList ──────────────────────────────────────────────────────────

  describe('enabledVcList', () => {
    it('includes seki when sequ is enabled', () => {
      expect(service.enabledVcList()).toContain('seki');
    });

    it('includes seki when kica is enabled but sequ is not', () => {
      service.togglePark('sequ');
      expect(service.enabledVcList()).toContain('seki');
    });

    it('omits seki when both sequ and kica are disabled', () => {
      service.togglePark('sequ');
      service.togglePark('kica');
      expect(service.enabledVcList()).not.toContain('seki');
    });

    it('includes all enabled park codes', () => {
      service.togglePark('grca');
      expect(service.enabledVcList()).toContain('yell');
      expect(service.enabledVcList()).not.toContain('grca');
    });
  });
});
