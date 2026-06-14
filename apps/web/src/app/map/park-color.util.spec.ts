import { describe, expect, it } from 'vitest';
import { parkColor } from './park-color.util';

describe('parkColor', () => {
  it('returns a valid hex colour string', () => {
    expect(parkColor('yell')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('is deterministic', () => {
    expect(parkColor('yell')).toBe(parkColor('yell'));
    expect(parkColor('grca')).toBe(parkColor('grca'));
  });

  it('handles an empty string without throwing', () => {
    expect(() => parkColor('')).not.toThrow();
    expect(parkColor('')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('returns different colours for distinct codes', () => {
    const codes = ['yell', 'grca', 'yose', 'acad', 'romo', 'grte'];
    const colours = new Set(codes.map(parkColor));
    expect(colours.size).toBeGreaterThan(1);
  });
});
