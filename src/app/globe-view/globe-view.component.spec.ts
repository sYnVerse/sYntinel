import { SimpleChange } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GlobeViewComponent } from './globe-view.component';
import type { GlobeOutagePoint, OutageDto } from '../outage.models';
import { CLOUD_REGIONS_AND_IXPS, SUBMARINE_CABLES } from './network-layers';

function makeDto(overrides: Partial<OutageDto> = {}): OutageDto {
  return {
    id: 'simulated-github',
    title: 'GitHub',
    description: 'Operational',
    link: 'https://www.githubstatus.com',
    thumbnail: 'https://cdn.simpleicons.org/github/10B981',
    latencyMs: 80,
    latitude: 37.7749,
    longitude: -122.4194,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'github',
    timestamp: 1700000000000,
    ...overrides,
  };
}

type GlobeViewInternals = {
  alive: boolean;
  globe: unknown;
  borderPaths: Array<{ kind: 'border'; pnts: [number, number][]; style: 'base' | 'glow1' | 'glow2' }> | null;
  countryFeatures: unknown[] | null;
  outagePoints: GlobeOutagePoint[];
  preloadGlobeAssets(): Promise<unknown>;
  fetchAndApplyOutages(isInitial: boolean): Promise<void>;
  latencyToPointAltitude(latencyMs: number): number;
  applyOutageMarkerAppearance(mat: THREE.MeshLambertMaterial, d: OutageDto & { markerId: string; kind: 'outage' }): void;
  hoveredMarkerId: string | null;
  syncNetworkLayers(): void;
};

function createGlobeMock() {
  const state: {
    paths: unknown[];
    points: unknown[];
    arcs: unknown[];
    polygons: unknown[];
    pathLabel?: (d: object) => string;
    pointLabel?: (d: object) => string;
    arcLabel?: (d: object) => string;
  } = {
    paths: [],
    points: [],
    arcs: [],
    polygons: [],
  };

  const mock: Record<string, unknown> = {};
  const chainable = (name: string, fn?: (...args: unknown[]) => void) => {
    mock[name] = vi.fn((...args: unknown[]) => {
      fn?.(...args);
      return mock;
    });
  };

  chainable('polygonsData', (d) => { state.polygons = d as unknown[]; });
  chainable('polygonAltitude');
  chainable('polygonCapColor');
  chainable('polygonSideColor');
  chainable('polygonStrokeColor');
  chainable('polygonsTransitionDuration');
  chainable('pathsData', (d) => { state.paths = d as unknown[]; });
  chainable('pathPoints');
  chainable('pathPointLat');
  chainable('pathPointLng');
  chainable('pathPointAlt');
  chainable('pathStroke');
  chainable('pathColor');
  chainable('pathLabel', (fn) => { state.pathLabel = fn as (d: object) => string; });
  chainable('pathResolution');
  chainable('pathTransitionDuration');
  chainable('pointsData', (d) => { state.points = d as unknown[]; });
  chainable('pointLat');
  chainable('pointLng');
  chainable('pointAltitude');
  chainable('pointRadius');
  chainable('pointColor');
  chainable('pointLabel', (fn) => { state.pointLabel = fn as (d: object) => string; });
  chainable('pointsTransitionDuration');
  chainable('arcsData', (d) => { state.arcs = d as unknown[]; });
  chainable('arcStartLat');
  chainable('arcStartLng');
  chainable('arcEndLat');
  chainable('arcEndLng');
  chainable('arcColor');
  chainable('arcAltitudeAutoScale');
  chainable('arcStroke');
  chainable('arcDashLength');
  chainable('arcDashGap');
  chainable('arcDashAnimateTime');
  chainable('arcLabel', (fn) => { state.arcLabel = fn as (d: object) => string; });
  chainable('arcsTransitionDuration');
  chainable('customLayerData');
  chainable('backgroundColor');
  chainable('showAtmosphere');
  chainable('atmosphereColor');
  chainable('atmosphereAltitude');
  chainable('renderer', () => undefined);
  chainable('globeMaterial', () => undefined);

  return { mock, state };
}

describe('GlobeViewComponent', () => {
  let fixture: ComponentFixture<GlobeViewComponent>;
  let component: GlobeViewComponent;
  let httpMock: HttpTestingController;
  let consoleErrorSpy: MockInstance<typeof console.error>;

  beforeEach(async () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await TestBed.configureTestingModule({
      imports: [GlobeViewComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(GlobeViewComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);

    // Prevent WebGL / external texture fetches in unit tests
    vi.spyOn(component as unknown as GlobeViewInternals, 'preloadGlobeAssets').mockReturnValue(
      new Promise(() => {}),
    );
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
    fixture.destroy();
  });

  it('creates with loading overlay visible and fetches outages immediately in parallel with preload', () => {
    fixture.detectChanges();
    expect(component).toBeTruthy();
    expect(component.globeLoading).toBe(true);
    expect(fixture.nativeElement.querySelector('.globe-loading')).not.toBeNull();

    const req = httpMock.expectOne('/api/outages?simulate=none');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('fetches outages, parses mode/provider headers, filters invalid DTOs, and emits catalog', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    const emitSpy = vi.spyOn(component.outagesCatalogChange, 'emit');

    const promise = internals.fetchAndApplyOutages(true);
    const req = httpMock.expectOne('/api/outages?simulate=none');
    expect(req.request.method).toBe('GET');

    req.flush(
      [
        makeDto({ id: 'live-1', title: 'Valid' }),
        makeDto({ id: '', title: 'Missing ID' }),
        makeDto({ id: 'bad-lat', latitude: NaN }),
        makeDto({ id: 'bad-lng', longitude: Infinity }),
      ],
      {
        headers: {
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'statusgator',
        },
      },
    );

    await promise;

    expect(emitSpy).toHaveBeenCalledTimes(1);
    const payload = emitSpy.mock.calls[0][0]!;
    expect(payload.mode).toBe('live');
    expect(payload.provider).toBe('statusgator');
    expect(payload.outages.length).toBe(1);
    expect(payload.outages[0].markerId).toBe('live-1');
  });

  it('defaults mode and provider to simulated when response headers are omitted', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    const emitSpy = vi.spyOn(component.outagesCatalogChange, 'emit');

    const promise = internals.fetchAndApplyOutages(true);
    httpMock.expectOne('/api/outages?simulate=none').flush([makeDto()]);
    await promise;

    const payload = emitSpy.mock.calls[0][0]!;
    expect(payload.mode).toBe('simulated');
    expect(payload.provider).toBe('simulated');
  });

  it('emits unavailable mode when /api/outages fails', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    const emitSpy = vi.spyOn(component.outagesCatalogChange, 'emit');

    const promise = internals.fetchAndApplyOutages(true);
    httpMock.expectOne('/api/outages?simulate=none').flush('Server Error', {
      status: 500,
      statusText: 'Internal Server Error',
    });
    await promise;

    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledTimes(1);
    expect(emitSpy).toHaveBeenCalledWith({
      outages: [],
      mode: 'unavailable',
      provider: 'unavailable',
    });
  });

  it('emits outageSelected once when initialOutageQuery matches (case-insensitive)', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    component.initialOutageQuery = 'SIMULATED-GITHUB';
    const selectSpy = vi.spyOn(component.outageSelected, 'emit');

    const first = internals.fetchAndApplyOutages(true);
    httpMock.expectOne('/api/outages?simulate=none').flush([makeDto({ id: 'simulated-github' })]);
    await first;

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(selectSpy.mock.calls[0][0]?.markerId).toBe('simulated-github');

    // Subsequent fetch must not re-emit initialOutageQuery
    const second = internals.fetchAndApplyOutages(false);
    httpMock.expectOne('/api/outages?simulate=none').flush([makeDto({ id: 'simulated-github' })]);
    await second;

    expect(selectSpy).toHaveBeenCalledTimes(1);
  });

  it('re-fetches with simulate param when currentSimulation changes after first change', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;

    component.ngOnChanges({
      currentSimulation: new SimpleChange(undefined, 'none', true),
    });
    httpMock.expectNone('/api/outages?simulate=none');

    component.currentSimulation = 'solar-flare';
    component.ngOnChanges({
      currentSimulation: new SimpleChange('none', 'solar-flare', false),
    });

    const req = httpMock.expectOne('/api/outages?simulate=solar-flare');
    expect(req.request.method).toBe('GET');
    req.flush([makeDto({ status: 'down', latencyMs: 6500 })]);
    await Promise.resolve();
  });

  it('maps latencyMs monotonically and clamps invalid/extreme values', () => {
    const internals = component as unknown as GlobeViewInternals;

    const a0 = internals.latencyToPointAltitude(0);
    const aNeg = internals.latencyToPointAltitude(-50);
    const aNaN = internals.latencyToPointAltitude(NaN);
    const a30 = internals.latencyToPointAltitude(30);
    const a300 = internals.latencyToPointAltitude(300);
    const a1500 = internals.latencyToPointAltitude(1500);
    const a5000 = internals.latencyToPointAltitude(5000);
    const aHuge = internals.latencyToPointAltitude(99999);

    expect(a0).toBe(a30);
    expect(aNeg).toBe(a30);
    expect(aNaN).toBe(a30);
    expect(a300).toBeGreaterThan(a30);
    expect(a1500).toBeGreaterThan(a300);
    expect(a5000).toBeGreaterThan(a1500);
    expect(aHuge).toBe(a5000);
  });

  it('applies distinct colors and emissive intensity for down, degraded, up, and hovered markers', () => {
    const internals = component as unknown as GlobeViewInternals;
    const mat = new THREE.MeshLambertMaterial();

    const downPt = { ...makeDto({ id: 'd', status: 'down' }), markerId: 'd', kind: 'outage' as const };
    const degPt = { ...makeDto({ id: 'g', status: 'degraded' }), markerId: 'g', kind: 'outage' as const };
    const upPt = { ...makeDto({ id: 'u', status: 'up' }), markerId: 'u', kind: 'outage' as const };

    internals.applyOutageMarkerAppearance(mat, downPt);
    expect(mat.emissiveIntensity).toBe(1.5);
    const downHex = mat.color.getHexString();

    internals.applyOutageMarkerAppearance(mat, degPt);
    expect(mat.emissiveIntensity).toBe(1.05);
    expect(mat.color.getHexString()).not.toBe(downHex);

    internals.applyOutageMarkerAppearance(mat, upPt);
    expect(mat.emissiveIntensity).toBe(1.05);

    internals.hoveredMarkerId = 'd';
    internals.applyOutageMarkerAppearance(mat, downPt);
    expect(mat.emissiveIntensity).toBe(0.68);
    expect(mat.color.getHexString()).not.toBe(downHex);

    mat.dispose();
  });

  it('ignores in-flight fetch results after ngOnDestroy', async () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    const emitSpy = vi.spyOn(component.outagesCatalogChange, 'emit');

    const promise = internals.fetchAndApplyOutages(true);
    const req = httpMock.expectOne('/api/outages?simulate=none');
    component.ngOnDestroy();
    req.flush([makeDto()]);
    await promise;

    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('merges submarine cables with borderPaths without overwriting borders and escapes tooltips', () => {
    const internals = component as unknown as GlobeViewInternals;
    const { mock, state } = createGlobeMock();
    internals.globe = mock;
    internals.countryFeatures = [{ properties: { ISO_A2: 'US' }, geometry: { type: 'Polygon', coordinates: [] } }];
    const borders = [
      { kind: 'border' as const, pnts: [[25, -125], [49, -67]] as [number, number][], style: 'base' as const },
    ];
    internals.borderPaths = borders;

    component.networkLayers = { blastRadiusArcs: false, cloudRegionsIxps: false, submarineCables: true };
    component.ngOnChanges({
      networkLayers: new SimpleChange(undefined, component.networkLayers, false),
    });

    expect(state.paths.length).toBe(borders.length + SUBMARINE_CABLES.length);
    const borderItem = state.paths[0] as { kind: string };
    const cableItem = state.paths[1] as { kind: string; name: string; route: string };
    expect(borderItem.kind).toBe('border');
    expect(cableItem.kind).toBe('cable');
    expect(state.pathLabel?.(borderItem)).toBe('');
    expect(state.pathLabel?.(cableItem)).toContain(cableItem.name);

    // Turning cables off must preserve borderPaths
    component.networkLayers = { blastRadiusArcs: false, cloudRegionsIxps: false, submarineCables: false };
    component.ngOnChanges({
      networkLayers: new SimpleChange(undefined, component.networkLayers, false),
    });
    expect(state.paths.length).toBe(borders.length);
    expect((state.paths[0] as { kind: string }).kind).toBe('border');
  });

  it('toggles cloud regions/IXPs and blast-radius arcs, and clears all 3 layers in focusMode', () => {
    const internals = component as unknown as GlobeViewInternals;
    const { mock, state } = createGlobeMock();
    internals.globe = mock;
    internals.borderPaths = [
      { kind: 'border', pnts: [[25, -125], [49, -67]], style: 'base' },
    ];
    internals.outagePoints = [
      { ...makeDto({ id: 'aws', service: 'aws', title: 'AWS <Core>', status: 'down', latitude: 38.03, longitude: -78.5 }), markerId: 'aws', kind: 'outage' },
      { ...makeDto({ id: 'vercel', service: 'vercel', title: 'Vercel', status: 'degraded', latitude: 52.52, longitude: 13.4 }), markerId: 'vercel', kind: 'outage' },
    ];

    component.networkLayers = {
      blastRadiusArcs: true,
      cloudRegionsIxps: true,
      submarineCables: true,
    };
    internals.syncNetworkLayers();

    expect(state.points.length).toBe(CLOUD_REGIONS_AND_IXPS.length);
    expect(state.arcs.length).toBeGreaterThanOrEqual(1);
    expect(state.paths.length).toBe(1 + SUBMARINE_CABLES.length);

    // Arc tooltip escapes HTML characters
    const arcLabelHtml = state.arcLabel?.(state.arcs[0] as object) ?? '';
    expect(arcLabelHtml).toContain('AWS &lt;Core&gt;');
    expect(arcLabelHtml).not.toContain('AWS <Core>');

    // Entering focusMode clears all overlay layers
    component.focusMode = true;
    internals.syncNetworkLayers();
    expect(state.points).toEqual([]);
    expect(state.arcs).toEqual([]);
    expect(state.paths).toEqual([]);
  });

  it('only updates the specific globe layer that changed in networkLayers', () => {
    const internals = component as unknown as GlobeViewInternals;
    const { mock } = createGlobeMock();
    internals.globe = mock;

    const polygonsData = mock['polygonsData'] as ReturnType<typeof vi.fn>;
    const pathsData = mock['pathsData'] as ReturnType<typeof vi.fn>;
    const pointsData = mock['pointsData'] as ReturnType<typeof vi.fn>;
    const arcsData = mock['arcsData'] as ReturnType<typeof vi.fn>;

    const base = { blastRadiusArcs: false, cloudRegionsIxps: false, submarineCables: false };
    const withPoints = { ...base, cloudRegionsIxps: true };
    component.networkLayers = withPoints;
    component.ngOnChanges({
      networkLayers: new SimpleChange(base, withPoints, false),
    });
    expect(pointsData).toHaveBeenCalledTimes(1);
    expect(polygonsData).not.toHaveBeenCalled();
    expect(pathsData).not.toHaveBeenCalled();
    expect(arcsData).not.toHaveBeenCalled();

    polygonsData.mockClear();
    pathsData.mockClear();
    pointsData.mockClear();
    arcsData.mockClear();

    const withArcs = { ...withPoints, blastRadiusArcs: true };
    component.networkLayers = withArcs;
    component.ngOnChanges({
      networkLayers: new SimpleChange(withPoints, withArcs, false),
    });
    expect(arcsData).toHaveBeenCalledTimes(1);
    expect(polygonsData).not.toHaveBeenCalled();
    expect(pathsData).not.toHaveBeenCalled();
    expect(pointsData).not.toHaveBeenCalled();

    polygonsData.mockClear();
    pathsData.mockClear();
    pointsData.mockClear();
    arcsData.mockClear();

    const withCables = { ...withArcs, submarineCables: true };
    component.networkLayers = withCables;
    component.ngOnChanges({
      networkLayers: new SimpleChange(withArcs, withCables, false),
    });
    expect(pathsData).toHaveBeenCalledTimes(1);
    expect(polygonsData).not.toHaveBeenCalled();
    expect(pointsData).not.toHaveBeenCalled();
    expect(arcsData).not.toHaveBeenCalled();
  });
});
