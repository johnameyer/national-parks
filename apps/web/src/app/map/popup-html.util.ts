import type { ParkDistance } from '../services/nps.service';

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function boundaryPopupHtml(name: string, state: string, color: string): string {
  return `<strong style="color:${color}">${name}</strong>` +
         (state ? `<div style="color:#666;font-size:.85rem">${state}</div>` : '');
}

export function airportPopupHtml(p: { name: string; iataCode: string; ident: string; type: string; municipality: string; state: string }): string {
  const typeLabel: Record<string, string> = {
    large_airport: 'Large airport', medium_airport: 'Medium airport', small_airport: 'Small airport',
  };
  const code = p.iataCode || p.ident;
  return `<strong style="font-size:1rem">✈ ${p.name}</strong>` +
         `<div style="color:#666;margin:.25rem 0">${p.municipality}, ${p.state}</div>` +
         `<div style="font-size:.85rem">` +
           (code ? `<span style="background:#1a1a2e;color:#fff;padding:1px 5px;border-radius:3px;margin-right:4px">${code}</span>` : '') +
           `${typeLabel[p.type] ?? p.type}` +
         `</div>`;
}

export function routePopupHtml(
  p: { srcName: string; tgtName: string; distanceMi: number; durationMin: number; color: string },
  cycleHint: string,
): string {
  return `<div style="font-size:.85rem;line-height:1.4">` +
         `<div style="font-weight:600;color:${p.color}">${p.srcName}</div>` +
         `<div style="color:#aaa;font-size:.75rem;margin:.1rem 0">to</div>` +
         `<div style="font-weight:600">${p.tgtName}</div>` +
         `<div style="color:#666;margin-top:.4rem">${Math.round(p.distanceMi)} mi · ${formatDuration(p.durationMin)}</div>` +
         cycleHint +
         `</div>`;
}

function airportRowHtml(label: string, name: string, code: string, mi: number | null, min: number | null): string {
  if (!name) return '';
  const time = min != null ? formatDuration(min) : '';
  return `<div style="display:flex;justify-content:space-between;align-items:baseline;font-size:.82rem;padding:2px 0">` +
         `<span><span style="color:#888;font-size:.75rem">${label}</span> ` +
         `<span style="font-weight:500">${name}</span>` +
         (code ? ` <span style="background:#1a1a2e;color:#fff;padding:1px 4px;border-radius:3px;font-size:.7rem">${code}</span>` : '') +
         `</span>` +
         `<span style="color:#666;margin-left:.5rem;white-space:nowrap">${mi} mi · ${time}</span>` +
         `</div>`;
}

function neighboursHtml(neighbours: ParkDistance[]): string {
  if (!neighbours.length) return '';
  return `<div style="margin-top:.6rem;border-top:1px solid #eee;padding-top:.5rem">` +
         `<div style="font-size:.75rem;color:#888;text-transform:uppercase;letter-spacing:.05em;margin-bottom:.3rem">Nearby parks by drive</div>` +
         neighbours.slice(0, 5).map(n =>
           `<div style="display:flex;justify-content:space-between;font-size:.82rem;padding:1px 0">` +
           `<span style="font-weight:500">${n.parkCode.toUpperCase()}</span>` +
           `<span style="color:#666">${Math.round(n.distanceMi)} mi · ${formatDuration(n.durationMin)}</span>` +
           `</div>`,
         ).join('') +
         `</div>`;
}

export function vcPopupHtml(
  p: {
    name: string; color: string; city: string; state: string; description: string;
    largeAirportName: string; largeAirportCode: string; largeAirportMi: number | null; largeAirportMin: number | null;
    mediumAirportName: string; mediumAirportCode: string; mediumAirportMi: number | null; mediumAirportMin: number | null;
  },
  neighbours: ParkDistance[],
): string {
  const location    = [p.city, p.state].filter(Boolean).join(', ');
  const airportHtml = (p.largeAirportName || p.mediumAirportName)
    ? `<div style="margin-top:.6rem;border-top:1px solid #eee;padding-top:.5rem">` +
      airportRowHtml('Large',  p.largeAirportName,  p.largeAirportCode,  p.largeAirportMi,  p.largeAirportMin) +
      airportRowHtml('Medium', p.mediumAirportName, p.mediumAirportCode, p.mediumAirportMi, p.mediumAirportMin) +
      `</div>`
    : '';

  return `<strong style="font-size:1rem;color:${p.color}">${p.name}</strong>` +
         (location ? `<div style="color:#666;margin:.25rem 0">${location}</div>` : '') +
         `<p style="margin:.5rem 0 0">${p.description.slice(0, 200)}${p.description.length > 200 ? '…' : ''}</p>` +
         airportHtml +
         neighboursHtml(neighbours);
}
