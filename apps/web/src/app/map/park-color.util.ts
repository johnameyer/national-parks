export const PALETTE = [
  '#e63946', '#0a9396', '#005f73', '#ca6702',
  '#bb3e03', '#457b9d', '#606c38', '#ae2012', '#7209b7',
  '#219ebc', '#9b2226', '#3a86ff', '#8338ec',
  '#ff006e', '#06d6a0', '#ef476f', '#118ab2', '#d62828',
];

const OFFSETS = [-4, -2, 0, 2, 4];

function hashCode(s: string): number {
  let h = 0;
  for (const c of s) h = Math.imul(31, h) + c.charCodeAt(0);
  return Math.abs(h);
}

export function parkColor(parkCode: string): string {
  return PALETTE[hashCode(parkCode) % PALETTE.length];
}

export function lineOffsetFor(code: string): number {
  return OFFSETS[hashCode(code) % OFFSETS.length];
}
