import { test, expect, type Page } from '@playwright/test';

// ─── Stub data ────────────────────────────────────────────────────────────────

const STUB_BOUNDARIES = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { UNIT_CODE: 'YELL', UNIT_NAME: 'Yellowstone National Park', PARKNAME: 'Yellowstone', STATE: 'WY' },
      geometry: { type: 'Point', coordinates: [-110.5, 44.5] },
    },
    {
      type: 'Feature',
      properties: { UNIT_CODE: 'GRCA', UNIT_NAME: 'Grand Canyon National Park', PARKNAME: 'Grand Canyon', STATE: 'AZ' },
      geometry: { type: 'Point', coordinates: [-112.1, 36.1] },
    },
  ],
};

const STUB_CENTERS = [
  {
    id: '1', name: 'Old Faithful Visitor Center', parkCode: 'yell',
    description: 'Main VC', latitude: '44.46', longitude: '-110.83',
    addresses: [{ city: 'Yellowstone', stateCode: 'WY', type: 'Physical' }],
    operatingHours: [],
  },
];

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

// Minimal MapLibre GL style — causes the map `load` event to fire immediately
// without fetching any external tiles, sprites, or glyphs.
const STUB_STYLE = JSON.stringify({ version: 8, sources: {}, layers: [] });

async function interceptData(page: Page) {
  // Stub the tile-server style so MapLibre fires `load` without network round-trips.
  await page.route('https://tiles.openfreemap.org/**', r =>
    r.fulfill({ contentType: 'application/json', body: STUB_STYLE }));

  await page.route('**/data/park-boundaries.geojson', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(STUB_BOUNDARIES) }));
  await page.route('**/data/visitor-centers.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(STUB_CENTERS) }));
  await page.route('**/data/airports.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }));
  await page.route('**/data/park-distances.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ yell: [], grca: [] }) }));
  await page.route('**/data/park-routes.geojson', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(EMPTY_FC) }));
  await page.route('**/data/park-airport-distances.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(
      { yell: { large: null, medium: null }, grca: { large: null, medium: null } },
    ) }));
  await page.route('**/data/park-airport-routes.geojson', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(EMPTY_FC) }));
}

// Parks are sorted alphabetically: Grand Canyon < Yellowstone
const PANEL_TAB  = '.panel-tab';
const PARK_ITEMS = '.park-item';
const NONE_BTN   = '.action-btn >> text=None';
const ALL_BTN    = '.action-btn >> text=All';
const DRIVE_LABEL  = '.drive-label';
const DRIVE_SLIDER = '.drive-slider';

// ─── Tests ────────────────────────────────────────────────────────────────────

test.describe('Park map panel', () => {
  // The map `load` event must fire before data is fetched; give it 20 s in CI.
  const PANEL_TIMEOUT = 20_000;

  test('panel tab appears once data has loaded', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await expect(page.locator(PANEL_TAB)).toBeVisible({ timeout: PANEL_TIMEOUT });
  });

  test('panel tab shows enabled/total count', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await expect(page.locator(PANEL_TAB)).toContainText('2/2', { timeout: PANEL_TIMEOUT });
  });

  test('opening the panel lists parks alphabetically', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await expect(page.locator(PARK_ITEMS)).toHaveCount(2);
    await expect(page.locator(PARK_ITEMS).first()).toContainText('Grand Canyon');
    await expect(page.locator(PARK_ITEMS).last()).toContainText('Yellowstone');
  });

  test('"None" disables all parks and updates the count', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await page.locator(NONE_BTN).click();
    await expect(page.locator(PANEL_TAB)).toContainText('0/2');
  });

  test('"All" re-enables all parks after "None"', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await page.locator(NONE_BTN).click();
    await page.locator(ALL_BTN).click();
    await expect(page.locator(PANEL_TAB)).toContainText('2/2');
  });

  test('toggling a park checkbox decrements the count', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await page.locator(PARK_ITEMS).first().locator('input[type="checkbox"]').click();
    await expect(page.locator(PANEL_TAB)).toContainText('1/2');
  });

  test('toggling a park off then on restores the count', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    const first = page.locator(PARK_ITEMS).first().locator('input[type="checkbox"]');
    await first.click();
    await first.click();
    await expect(page.locator(PANEL_TAB)).toContainText('2/2');
  });

  test('disabled parks are persisted to localStorage', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await page.locator(NONE_BTN).click();
    const stored = await page.evaluate(() => localStorage.getItem('disabled-parks'));
    expect(JSON.parse(stored!).sort()).toEqual(['grca', 'yell']);
  });

  test('disabled parks survive a page reload', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(PANEL_TAB).click({ timeout: PANEL_TIMEOUT });
    await page.locator(PARK_ITEMS).first().locator('input[type="checkbox"]').click();
    await expect(page.locator(PANEL_TAB)).toContainText('1/2');

    await interceptData(page); // re-register routes for reload
    await page.reload();
    await expect(page.locator(PANEL_TAB)).toContainText('1/2', { timeout: PANEL_TIMEOUT });
  });

  test('drive control is visible without opening the park panel', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await expect(page.locator(DRIVE_LABEL)).toBeVisible({ timeout: PANEL_TIMEOUT });
    await expect(page.locator(DRIVE_SLIDER)).toBeVisible();
  });

  test('drive-time slider defaults to 6 h', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await expect(page.locator(DRIVE_LABEL)).toContainText('6h', { timeout: PANEL_TIMEOUT });
  });

  test('drive-time slider change updates the label', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(DRIVE_SLIDER).waitFor({ state: 'visible', timeout: PANEL_TIMEOUT });
    await page.locator(DRIVE_SLIDER).evaluate((el: HTMLInputElement) => {
      el.value = '8';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator(DRIVE_LABEL)).toContainText('8h');
  });

  test('drive-time setting persists to localStorage', async ({ page }) => {
    await interceptData(page);
    await page.goto('/');
    await page.locator(DRIVE_SLIDER).waitFor({ state: 'visible', timeout: PANEL_TIMEOUT });
    await page.locator(DRIVE_SLIDER).evaluate((el: HTMLInputElement) => {
      el.value = '10';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const stored = await page.evaluate(() => localStorage.getItem('max-drive-hours'));
    expect(stored).toBe('10');
  });
});
