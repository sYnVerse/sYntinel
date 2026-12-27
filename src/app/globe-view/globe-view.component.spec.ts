import { SimpleChange } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GlobeViewComponent, isSoftwareWebGlRenderer } from './globe-view.component';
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
  borderPaths: Array<{
    kind: 'border';
    pnts: [number, number][];
    style: 'base' | 'glow1' | 'glow2';
  }> | null;
  countryFeatures: unknown[] | null;
  outagePoints: GlobeOutagePoint[];
  preloadGlobeAssets(): Promise<unknown>;
  fetchAndApplyOutages(isInitial: boolean): Promise<void>;
  latencyToPointAltitude(latencyMs: number): number;
  applyOutageMarkerAppearance(
    mat: THREE.MeshLambertMaterial,
    d: OutageDto & { markerId: string; kind: 'outage' },
  ): void;
  hoveredMarkerId: string | null;
  syncNetworkLayers(): void;
  handleCustomLayerHover(point: object | null | undefined): void;
  applyRendererPerformance(globe: unknown): void;
  configureBloom(globe: unknown): void;
  applyBloomForFocus(): void;
  startIntroOrRevealImmediately(globe: unknown): void;
  scheduleRevealGlobeAndStartIntro(globe: unknown): void;
  hideLoadingOverlay(): void;
  stepGlobeIntroAnimation(now?: number): void;
  softwareWebGl: boolean;
  bloomConfigured: boolean;
  globeBloomPass: { enabled: boolean } | null;
  introAnimationActive: boolean;
  introElapsedMs: number;
  introLastFrameTime: number | null;
  introScene: THREE.Scene | null;
  loadingFadeTimer: ReturnType<typeof setTimeout> | null;
  initialLayersMounted: boolean;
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
    mock[name] = vi.fn<(...args: any[]) => any>((...args: unknown[]) => {
      fn?.(...args);
      return mock;
    });
  };

  chainable('polygonsData', (d) => {
    state.polygons = d as unknown[];
  });
  chainable('polygonAltitude');
  chainable('polygonCapColor');
  chainable('polygonSideColor');
  chainable('polygonStrokeColor');
  chainable('polygonsTransitionDuration');
  chainable('pathsData', (d) => {
    state.paths = d as unknown[];
  });
  chainable('pathPoints');
  chainable('pathPointLat');
  chainable('pathPointLng');
  chainable('pathPointAlt');
  chainable('pathStroke');
  chainable('pathColor');
  chainable('pathLabel', (fn) => {
    state.pathLabel = fn as (d: object) => string;
  });
  chainable('pathResolution');
  chainable('pathTransitionDuration');
  chainable('pointsData', (d) => {
    state.points = d as unknown[];
  });
  chainable('pointLat');
  chainable('pointLng');
  chainable('pointAltitude');
  chainable('pointRadius');
  chainable('pointColor');
  chainable('pointLabel', (fn) => {
    state.pointLabel = fn as (d: object) => string;
  });
  chainable('pointsTransitionDuration');
  chainable('arcsData', (d) => {
    state.arcs = d as unknown[];
  });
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
  chainable('arcLabel', (fn) => {
    state.arcLabel = fn as (d: object) => string;
  });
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

    const downPt = {
      ...makeDto({ id: 'd', status: 'down' }),
      markerId: 'd',
      kind: 'outage' as const,
    };
    const degPt = {
      ...makeDto({ id: 'g', status: 'degraded' }),
      markerId: 'g',
      kind: 'outage' as const,
    };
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
    internals.countryFeatures = [
      { properties: { ISO_A2: 'US' }, geometry: { type: 'Polygon', coordinates: [] } },
    ];
    const borders = [
      {
        kind: 'border' as const,
        pnts: [
          [25, -125],
          [49, -67],
        ] as [number, number][],
        style: 'base' as const,
      },
    ];
    internals.borderPaths = borders;

    component.networkLayers = {
      blastRadiusArcs: false,
      cloudRegionsIxps: false,
      submarineCables: true,
    };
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
    component.networkLayers = {
      blastRadiusArcs: false,
      cloudRegionsIxps: false,
      submarineCables: false,
    };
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
      {
        kind: 'border',
        pnts: [
          [25, -125],
          [49, -67],
        ],
        style: 'base',
      },
    ];
    internals.outagePoints = [
      {
        ...makeDto({
          id: 'aws',
          service: 'aws',
          title: 'AWS <Core>',
          status: 'down',
          latitude: 38.03,
          longitude: -78.5,
        }),
        markerId: 'aws',
        kind: 'outage',
      },
      {
        ...makeDto({
          id: 'vercel',
          service: 'vercel',
          title: 'Vercel',
          status: 'degraded',
          latitude: 52.52,
          longitude: 13.4,
        }),
        markerId: 'vercel',
        kind: 'outage',
      },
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

  it('classifies software vs hardware WebGL renderer strings accurately', () => {
    expect(
      isSoftwareWebGlRenderer(
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      ),
    ).toBe(true);
    expect(isSoftwareWebGlRenderer('Google SwiftShader')).toBe(true);
    expect(isSoftwareWebGlRenderer('Microsoft Basic Render Driver')).toBe(true);
    expect(
      isSoftwareWebGlRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11, D3D11)'),
    ).toBe(true);
    expect(isSoftwareWebGlRenderer('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(true);
    expect(isSoftwareWebGlRenderer('Mesa Software Rasterizer')).toBe(true);
    expect(isSoftwareWebGlRenderer('SOFTWARE')).toBe(true);

    expect(isSoftwareWebGlRenderer(null)).toBe(false);
    expect(isSoftwareWebGlRenderer('')).toBe(false);
    expect(
      isSoftwareWebGlRenderer(
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      ),
    ).toBe(false);
    expect(isSoftwareWebGlRenderer('Apple M3')).toBe(false);
    expect(isSoftwareWebGlRenderer('Intel(R) Iris(R) Xe Graphics')).toBe(false);
  });

  it('enables software-WebGL low-power mode: caps pixelRatio to 1, skips Bloom, and skips 3D intro', () => {
    const internals = component as unknown as GlobeViewInternals;
    const setPixelRatio = vi.fn<(...args: unknown[]) => unknown>();
    const addPass = vi.fn<(...args: unknown[]) => unknown>();
    const scene = new THREE.Scene();
    scene.scale.setScalar(1e-6);
    scene.rotation.set(0, Math.PI, 0);

    const origDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    try {
      const glMock = {
        getExtension: vi.fn<(...args: any[]) => any>((name: string) =>
          name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
        ),
        getParameter: vi.fn<(...args: any[]) => any>((param: number) =>
          param === 0x9246 ? 'ANGLE (Google, SwiftShader Device)' : null,
        ),
      };
      const globeMock = {
        renderer: () => ({
          getContext: () => glMock,
          setPixelRatio,
          getSize: () => new THREE.Vector2(800, 600),
        }),
        postProcessingComposer: () => ({ addPass }),
        scene: () => scene,
      };

      internals.applyRendererPerformance(globeMock);
      expect(internals.softwareWebGl).toBe(true);
      expect(setPixelRatio).toHaveBeenCalledWith(1);

      internals.configureBloom(globeMock);
      expect(addPass).not.toHaveBeenCalled();
      expect(internals.bloomConfigured).toBe(false);

      // Even if a pass already existed, applyBloomForFocus keeps it disabled
      internals.globeBloomPass = { enabled: true };
      component.focusMode = false;
      internals.applyBloomForFocus();
      expect(internals.globeBloomPass.enabled).toBe(false);

      internals.startIntroOrRevealImmediately(globeMock);
      expect(internals.introAnimationActive).toBe(false);
      expect(internals.introScene).toBeNull();
      expect(scene.scale.x).toBe(1);
      expect(scene.rotation.x).toBe(0);
      expect(scene.rotation.y).toBe(0);
      expect(scene.rotation.z).toBe(0);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: origDpr, configurable: true });
    }
  });

  it('falls back to hardware mode when WEBGL_debug_renderer_info is unavailable or throws', () => {
    const internals = component as unknown as GlobeViewInternals;
    const setPixelRatio = vi.fn<(...args: unknown[]) => unknown>();
    const origDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    try {
      const missingExtGlobe = {
        renderer: () => ({
          getContext: () => ({ getExtension: () => null, getParameter: () => null }),
          setPixelRatio,
        }),
      };
      internals.applyRendererPerformance(missingExtGlobe);
      expect(internals.softwareWebGl).toBe(false);
      expect(setPixelRatio).toHaveBeenCalledWith(1.5);

      setPixelRatio.mockClear();
      const throwingGlobe = {
        renderer: () => ({
          getContext: () => {
            throw new Error('context lost');
          },
          setPixelRatio,
        }),
      };
      internals.applyRendererPerformance(throwingGlobe);
      expect(internals.softwareWebGl).toBe(false);
      expect(setPixelRatio).toHaveBeenCalledWith(1.5);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: origDpr, configurable: true });
    }
  });

  it('clamps large frame deltas in stepGlobeIntroAnimation so stalls do not snap to scale = 1', () => {
    const internals = component as unknown as GlobeViewInternals;
    const scene = new THREE.Scene();
    scene.scale.setScalar(1e-6);
    scene.rotation.set(0, Math.PI * 2, 0);

    internals.introScene = scene;
    internals.introAnimationActive = true;
    internals.introElapsedMs = 0;
    internals.introLastFrameTime = 1000;

    // Simulate a 2000ms GC/OS stall
    internals.stepGlobeIntroAnimation(3000);
    expect(internals.introElapsedMs).toBe(50);
    expect(internals.introAnimationActive).toBe(true);
    expect(scene.scale.x).toBeLessThan(0.5);
    expect(scene.scale.x).toBeGreaterThan(0);

    // Negative delta (clock skew) must not regress elapsed time
    internals.stepGlobeIntroAnimation(2900);
    expect(internals.introElapsedMs).toBe(50);

    // Advance smoothly to completion using normal 50ms steps
    let t = 2900;
    for (let i = 0; i < 23; i += 1) {
      t += 50;
      internals.stepGlobeIntroAnimation(t);
    }
    expect(internals.introAnimationActive).toBe(false);
    expect(internals.introScene).toBeNull();
    expect(scene.scale.x).toBe(1);
    expect(scene.rotation.x).toBe(0);
    expect(scene.rotation.y).toBe(0);
    expect(scene.rotation.z).toBe(0);
  });

  it('skips 3D intro and hides loading overlay immediately when prefers-reduced-motion is active', () => {
    const origMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = vi.fn<(...args: any[]) => any>((query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: vi.fn<(...args: unknown[]) => unknown>(),
      removeListener: vi.fn<(...args: unknown[]) => unknown>(),
      addEventListener: vi.fn<(...args: unknown[]) => unknown>(),
      removeEventListener: vi.fn<(...args: unknown[]) => unknown>(),
      dispatchEvent: vi.fn<(...args: unknown[]) => unknown>(),
    })) as unknown as typeof matchMedia;

    try {
      const internals = component as unknown as GlobeViewInternals;
      const scene = new THREE.Scene();
      scene.scale.setScalar(1e-6);
      internals.softwareWebGl = false;

      internals.startIntroOrRevealImmediately({ scene: () => scene });
      expect(internals.introAnimationActive).toBe(false);
      expect(scene.scale.x).toBe(1);
      expect(scene.rotation.y).toBe(0);

      component.globeLoading = true;
      component.globeLoadingHiding = false;
      internals.hideLoadingOverlay();
      expect(component.globeLoadingHiding).toBe(true);
      expect(component.globeLoading).toBe(false);
      expect(internals.loadingFadeTimer).toBeNull();
    } finally {
      globalThis.matchMedia = origMatchMedia;
    }
  });

  it('mounts all initial network layers and warms up renderer before hiding overlay and starting intro', () => {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    const rafQueue: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = vi.fn<(...args: any[]) => any>(
      (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
    );
    globalThis.cancelAnimationFrame = vi.fn<(...args: unknown[]) => unknown>();

    try {
      const internals = component as unknown as GlobeViewInternals;
      internals.alive = true;
      const events: string[] = [];

      const { mock } = createGlobeMock();
      const origPolygons = mock['polygonsData'] as ReturnType<typeof vi.fn>;
      const origPaths = mock['pathsData'] as ReturnType<typeof vi.fn>;
      const origPoints = mock['pointsData'] as ReturnType<typeof vi.fn>;
      const origArcs = mock['arcsData'] as ReturnType<typeof vi.fn>;
      mock['polygonsData'] = vi.fn<(...args: any[]) => any>((...args: unknown[]) => {
        events.push('polygons');
        return origPolygons(...args);
      });
      mock['pathsData'] = vi.fn<(...args: any[]) => any>((...args: unknown[]) => {
        events.push('paths');
        return origPaths(...args);
      });
      mock['pointsData'] = vi.fn<(...args: any[]) => any>((...args: unknown[]) => {
        events.push('points');
        return origPoints(...args);
      });
      mock['arcsData'] = vi.fn<(...args: any[]) => any>((...args: unknown[]) => {
        events.push('arcs');
        return origArcs(...args);
      });
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera();
      mock['scene'] = () => scene;
      mock['camera'] = () => camera;
      mock['renderer'] = () => ({
        render: vi.fn<(...args: any[]) => any>(() => {
          events.push('render');
        }),
      });
      internals.globe = mock;

      const origHide = internals.hideLoadingOverlay.bind(internals);
      vi.spyOn(internals, 'hideLoadingOverlay').mockImplementation(() => {
        events.push('hideOverlay');
        origHide();
      });

      internals.scheduleRevealGlobeAndStartIntro(mock);
      expect(events).toEqual([]);

      // First animation frame mounts layers and warms up renderer while overlay is still visible
      const firstFrame = rafQueue.shift()!;
      firstFrame(16);
      expect(internals.initialLayersMounted).toBe(true);
      expect(component.globeLoadingHiding).toBe(false);
      expect(component.globeLoading).toBe(true);
      expect(events).toEqual(['polygons', 'paths', 'points', 'arcs', 'render']);

      // Second animation frame starts intro and begins overlay fade without redundant re-render
      const secondFrame = rafQueue.shift()!;
      secondFrame(32);
      expect(events).toEqual(['polygons', 'paths', 'points', 'arcs', 'render', 'hideOverlay']);
      expect(component.globeLoadingHiding).toBe(true);
      expect(component.globeLoading).toBe(true);
      expect(internals.introAnimationActive).toBe(true);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it('deduplicates custom layer hover events so markers only refresh when target changes', () => {
    const internals = component as unknown as GlobeViewInternals;
    internals.alive = true;
    const { mock } = createGlobeMock();
    internals.globe = mock;
    const customLayerData = mock['customLayerData'] as ReturnType<typeof vi.fn>;

    const ptA = { ...makeDto({ id: 'a' }), markerId: 'a', kind: 'outage' as const };
    const ptB = { ...makeDto({ id: 'b' }), markerId: 'b', kind: 'outage' as const };

    // Initial null/undefined hovers are no-ops
    internals.handleCustomLayerHover(null);
    internals.handleCustomLayerHover(undefined);
    expect(customLayerData).not.toHaveBeenCalled();

    // Hovering marker A refreshes once; repeated hover on A is a no-op
    internals.handleCustomLayerHover(ptA);
    internals.handleCustomLayerHover(ptA);
    expect(internals.hoveredMarkerId).toBe('a');
    expect(customLayerData).toHaveBeenCalledTimes(1);

    // Moving to marker B refreshes once
    internals.handleCustomLayerHover(ptB);
    expect(internals.hoveredMarkerId).toBe('b');
    expect(customLayerData).toHaveBeenCalledTimes(2);

    // Leaving to null refreshes once; subsequent null is a no-op
    internals.handleCustomLayerHover(null);
    internals.handleCustomLayerHover(null);
    expect(internals.hoveredMarkerId).toBeNull();
    expect(customLayerData).toHaveBeenCalledTimes(3);
  });

  it('fades .globe-loading out over 250ms and cleans up fade timer on ngOnDestroy', () => {
    vi.useFakeTimers();
    const origMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = vi.fn<(...args: any[]) => any>(() => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: vi.fn<(...args: unknown[]) => unknown>(),
      removeListener: vi.fn<(...args: unknown[]) => unknown>(),
      addEventListener: vi.fn<(...args: unknown[]) => unknown>(),
      removeEventListener: vi.fn<(...args: unknown[]) => unknown>(),
      dispatchEvent: vi.fn<(...args: unknown[]) => unknown>(),
    })) as unknown as typeof matchMedia;

    try {
      const internals = component as unknown as GlobeViewInternals;
      internals.alive = true;
      fixture.detectChanges();
      httpMock.expectOne('/api/outages?simulate=none').flush([]);

      // Normal fade lifecycle
      internals.hideLoadingOverlay();
      fixture.detectChanges();
      expect(component.globeLoadingHiding).toBe(true);
      expect(component.globeLoading).toBe(true);
      const overlay = fixture.nativeElement.querySelector('.globe-loading') as HTMLElement;
      expect(overlay.classList.contains('globe-loading--hiding')).toBe(true);

      vi.advanceTimersByTime(249);
      expect(component.globeLoading).toBe(true);

      vi.advanceTimersByTime(1);
      fixture.detectChanges();
      expect(component.globeLoading).toBe(false);
      expect(fixture.nativeElement.querySelector('.globe-loading')).toBeNull();

      // Cleanup on destroy before timer fires
      component.globeLoading = true;
      component.globeLoadingHiding = false;
      internals.alive = true;
      internals.hideLoadingOverlay();
      expect(internals.loadingFadeTimer).not.toBeNull();

      component.ngOnDestroy();
      expect(internals.loadingFadeTimer).toBeNull();

      vi.advanceTimersByTime(500);
      expect(component.globeLoading).toBe(true);
    } finally {
      globalThis.matchMedia = origMatchMedia;
      vi.useRealTimers();
    }
  });
});
