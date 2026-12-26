import * as THREE from 'three';
import {
  escapeHtml,
  type BlastRadiusArc,
  type CloudRegionOrIxp,
  type NetworkNodeCategory,
} from './network-layers';

export interface GeoFeature {
  properties: { ISO_A2?: string };
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface BorderPath {
  kind: 'border';
  pnts: [number, number][];
  style: 'base' | 'glow1' | 'glow2';
}

export interface CablePath {
  kind: 'cable';
  name: string;
  route: string;
  pnts: [number, number][];
}

export type GlobePathDatum = BorderPath | CablePath;

export interface GlobeAssetPreload {
  dayTex: THREE.Texture;
  nightTex: THREE.Texture;
  countryFeatures: GeoFeature[];
  borderPaths: BorderPath[];
  disposeTextures(): void;
}

export const CLOUD_NODE_COLORS: Readonly<Record<NetworkNodeCategory, string>> = {
  aws: 'rgba(245, 158, 11, 0.78)',
  gcp: 'rgba(96, 165, 250, 0.78)',
  azure: 'rgba(56, 189, 248, 0.78)',
  ixp: 'rgba(167, 139, 250, 0.82)',
};

const CLOUD_NODE_LABELS: Readonly<Record<NetworkNodeCategory, string>> = {
  aws: 'AWS',
  gcp: 'GCP',
  azure: 'Azure',
  ixp: 'IXP',
};

const SOFTWARE_WEBGL_RENDERER_PATTERN =
  /swiftshader|llvmpipe|software|microsoft basic render driver/i;

export function isSoftwareWebGlRenderer(rendererName: string | null): boolean {
  if (!rendererName) return false;
  return SOFTWARE_WEBGL_RENDERER_PATTERN.test(rendererName);
}

export function detectSoftwareWebGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext?.();
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererName = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    return isSoftwareWebGlRenderer(
      typeof rendererName === 'string' ? rendererName : null,
    );
  } catch {
    return false;
  }
}

export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function formatCloudNodeLabel(node: CloudRegionOrIxp): string {
  const category = CLOUD_NODE_LABELS[node.category] ?? node.category.toUpperCase();
  return `<div style="font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;line-height:1.35;padding:4px 6px;background:rgba(10,14,22,0.9);border:1px solid rgba(255,255,255,0.12);border-radius:4px;color:#e8eaed"><strong>${escapeHtml(node.name)}</strong><br/><span style="color:#94a3b8">${escapeHtml(category)} &middot; ${escapeHtml(node.code)}</span><br/><span style="color:#64748b">${escapeHtml(node.city)}</span></div>`;
}

export function formatCableLabel(cable: CablePath): string {
  return `<div style="font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;line-height:1.35;padding:4px 6px;background:rgba(10,14,22,0.9);border:1px solid rgba(34,211,238,0.28);border-radius:4px;color:#e8eaed"><strong style="color:#67e8f9">${escapeHtml(cable.name)}</strong><br/><span style="color:#94a3b8">${escapeHtml(cable.route)}</span></div>`;
}

export function formatBlastArcLabel(arc: BlastRadiusArc): string {
  const accent = arc.severity === 'down' ? '#f87171' : '#fbbf24';
  const severityTag = arc.severity === 'down' ? 'DOWN' : 'DEGRADED';
  return `<div style="font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;line-height:1.35;padding:4px 6px;background:rgba(10,14,22,0.9);border:1px solid rgba(255,255,255,0.14);border-radius:4px;color:#e8eaed"><span style="color:${accent};font-weight:700">${severityTag}</span> &middot; ${escapeHtml(arc.sourceLabel)} &rarr; ${escapeHtml(arc.targetLabel)}</div>`;
}

export function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

export function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5);
}

export function resolvePathAlt(datum: GlobePathDatum): number {
  if (datum.kind === 'cable') return 0.012;
  if (datum.style === 'glow1') return 0.0104;
  return datum.style === 'glow2' ? 0.0108 : 0.01;
}

export function resolvePathStroke(datum: GlobePathDatum): number | null {
  if (datum.kind === 'cable') return 0.75;
  if (datum.style === 'glow1') return 0.6;
  return datum.style === 'glow2' ? 0.85 : null;
}

export function resolvePathColor(datum: GlobePathDatum): string {
  if (datum.kind === 'cable') return 'rgba(34, 211, 238, 0.72)';
  if (datum.style === 'glow1') return 'rgba(150,225,255,0.22)';
  return datum.style === 'glow2' ? 'rgba(130,210,240,0.14)' : 'rgba(240,245,250,0.42)';
}

function addRingPaths(paths: BorderPath[], coords: [number, number][]): void {
  if (!coords || coords.length < 2) return;
  const pnts = coords.map(([lng, lat]) => [lat, lng] as [number, number]);
  paths.push({ kind: 'border', pnts, style: 'base' });
  paths.push({ kind: 'border', pnts, style: 'glow1' });
  paths.push({ kind: 'border', pnts, style: 'glow2' });
}

export function geojsonToBorderPaths(features: GeoFeature[]): BorderPath[] {
  const paths: BorderPath[] = [];
  for (const feature of features) {
    const geom = feature.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      (geom.coordinates as [number, number][][]).forEach((ring) => addRingPaths(paths, ring));
    } else if (geom.type === 'MultiPolygon') {
      (geom.coordinates as [number, number][][][]).forEach((poly) =>
        poly.forEach((ring) => addRingPaths(paths, ring)),
      );
    }
  }
  return paths;
}
