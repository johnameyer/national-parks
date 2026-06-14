import { afterNextRender, Component, ElementRef, inject, viewChild } from '@angular/core';
import { ParkFilterService } from './park-filter.service';
import { ParkMapService } from './park-map.service';

@Component({
  selector: 'app-park-map',
  providers: [ParkMapService],
  template: `
    <div #mapContainer class="map-container"></div>

    @if (filter.allParks().length > 0) {
      <div class="park-panel">
        <button class="panel-tab" (click)="panelOpen = !panelOpen">
          Parks ({{ filter.enabledParks().size }}/{{ filter.allParks().length }}) {{ panelOpen ? '▲' : '▼' }}
        </button>
        @if (panelOpen) {
          <div class="panel-body">
            <div class="panel-actions">
              <button class="action-btn" (click)="filter.enableAll()">All</button>
              <button class="action-btn" (click)="filter.disableAll()">None</button>
            </div>
            <div class="park-list">
              @for (park of filter.allParks(); track park.code) {
                <label class="park-item">
                  <input type="checkbox"
                    [checked]="filter.enabledParks().has(park.code)"
                    (change)="filter.togglePark(park.code)">
                  <span>{{ park.name }}</span>
                </label>
              }
            </div>
          </div>
        }
      </div>

      <div class="drive-control">
        <span class="drive-label">Max drive: <strong>{{ filter.maxDriveHours() }}h</strong></span>
        <button class="step-btn" (click)="filter.setMaxDriveHours(+(filter.maxDriveHours() - 0.5).toFixed(1))" [disabled]="filter.maxDriveHours() <= 1">−</button>
        <input class="drive-slider" type="range" min="1" max="12" step="0.5"
          [value]="filter.maxDriveHours()"
          (input)="filter.setMaxDriveHours(+$any($event.target).value)">
        <button class="step-btn" (click)="filter.setMaxDriveHours(+(filter.maxDriveHours() + 0.5).toFixed(1))" [disabled]="filter.maxDriveHours() >= 12">+</button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; height: 100dvh; position: relative; }
    .map-container { width: 100%; height: 100%; }

    .park-panel {
      position: fixed;
      top: 10px;
      left: 10px;
      z-index: 1000;
      background: #fff;
      border-radius: 4px;
      box-shadow: 0 1px 4px rgba(0,0,0,.3);
      min-width: 210px;
      max-width: 260px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .panel-tab {
      width: 100%;
      padding: 7px 12px;
      font-size: .8rem;
      font-weight: 600;
      background: none;
      border: none;
      cursor: pointer;
      text-align: left;
      border-radius: 4px;
    }
    .panel-tab:hover { background: #f5f5f5; }
    .panel-body { border-top: 1px solid #eee; }
    .drive-control {
      position: fixed;
      bottom: 32px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 1000;
      display: flex;
      align-items: center;
      gap: 10px;
      background: #fff;
      border-radius: 20px;
      box-shadow: 0 1px 4px rgba(0,0,0,.3);
      padding: 6px 16px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      pointer-events: auto;
    }
    .drive-label { font-size: .82rem; white-space: nowrap; }
    .drive-slider { width: 220px; cursor: pointer; height: 6px; accent-color: #444; }
    .step-btn {
      width: 30px;
      height: 30px;
      border: 1px solid #ccc;
      border-radius: 50%;
      background: #fff;
      font-size: 1.1rem;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      padding: 0;
    }
    .step-btn:hover:not(:disabled) { background: #f0f0f0; border-color: #999; }
    .step-btn:disabled { opacity: 0.35; cursor: default; }
    .panel-actions {
      display: flex;
      gap: 6px;
      padding: 6px 10px;
      border-bottom: 1px solid #eee;
    }
    .action-btn {
      font-size: .75rem;
      padding: 2px 8px;
      border: 1px solid #ccc;
      border-radius: 3px;
      background: #fff;
      cursor: pointer;
    }
    .action-btn:hover { background: #f0f0f0; }
    .park-list {
      max-height: 400px;
      overflow-y: auto;
      padding: 4px 0;
    }
    .park-item {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 3px 10px;
      font-size: .78rem;
      cursor: pointer;
      line-height: 1.3;
    }
    .park-item:hover { background: #f5f5f5; }
    .park-item input { flex-shrink: 0; cursor: pointer; }
  `],
})
export class ParkMapComponent {
  protected readonly filter = inject(ParkFilterService);
  private   readonly map    = inject(ParkMapService);
  private   readonly mapContainer = viewChild.required<ElementRef<HTMLDivElement>>('mapContainer');

  protected panelOpen = false;

  constructor() {
    afterNextRender(() => this.map.init(this.mapContainer().nativeElement));
  }
}
