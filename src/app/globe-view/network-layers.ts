import type { GlobeOutagePoint } from '../outage.models';

export interface GlobeNetworkLayers {
  blastRadiusArcs: boolean;
  cloudRegionsIxps: boolean;
  submarineCables: boolean;
}

export const GLOBE_NETWORK_LAYERS_STORAGE_KEY = 'syntinel.globeLayers.v2';

export const DEFAULT_GLOBE_NETWORK_LAYERS: Readonly<GlobeNetworkLayers> = Object.freeze({
  blastRadiusArcs: true,
  cloudRegionsIxps: true,
  submarineCables: true,
});

export function createDefaultGlobeNetworkLayers(): GlobeNetworkLayers {
  return {
    blastRadiusArcs: DEFAULT_GLOBE_NETWORK_LAYERS.blastRadiusArcs,
    cloudRegionsIxps: DEFAULT_GLOBE_NETWORK_LAYERS.cloudRegionsIxps,
    submarineCables: DEFAULT_GLOBE_NETWORK_LAYERS.submarineCables,
  };
}

export function countActiveNetworkLayers(layers: GlobeNetworkLayers): number {
  let count = 0;
  if (layers.blastRadiusArcs) count += 1;
  if (layers.cloudRegionsIxps) count += 1;
  if (layers.submarineCables) count += 1;
  return count;
}

function readStoredLayerBoolean(
  record: Record<string, unknown>,
  key: keyof GlobeNetworkLayers,
  fallback: boolean,
): boolean {
  return typeof record[key] === 'boolean' ? (record[key] as boolean) : fallback;
}

function parseStoredNetworkLayers(raw: string, defaults: GlobeNetworkLayers): GlobeNetworkLayers {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return defaults;
  }
  const record = parsed as Record<string, unknown>;
  return {
    blastRadiusArcs: readStoredLayerBoolean(record, 'blastRadiusArcs', defaults.blastRadiusArcs),
    cloudRegionsIxps: readStoredLayerBoolean(record, 'cloudRegionsIxps', defaults.cloudRegionsIxps),
    submarineCables: readStoredLayerBoolean(record, 'submarineCables', defaults.submarineCables),
  };
}

export function loadGlobeNetworkLayers(): GlobeNetworkLayers {
  const defaults = createDefaultGlobeNetworkLayers();
  try {
    if (typeof localStorage === 'undefined') {
      return defaults;
    }
    const raw = localStorage.getItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY);
    return raw ? parseStoredNetworkLayers(raw, defaults) : defaults;
  } catch {
    return defaults;
  }
}

export function saveGlobeNetworkLayers(layers: GlobeNetworkLayers): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const payload: GlobeNetworkLayers = {
      blastRadiusArcs: layers.blastRadiusArcs === true,
      cloudRegionsIxps: layers.cloudRegionsIxps === true,
      submarineCables: layers.submarineCables === true,
    };
    localStorage.setItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* ignore storage quota / private-browsing errors */
  }
}

export type NetworkNodeCategory = 'aws' | 'gcp' | 'azure' | 'ixp';

export interface CloudRegionOrIxp {
  id: string;
  name: string;
  code: string;
  category: NetworkNodeCategory;
  city: string;
  lat: number;
  lng: number;
}

/**
 * Curated hyperscaler regions and major Internet Exchange Points.
 * Bundled statically so enabling the layer requires zero runtime fetches.
 */
export const CLOUD_REGIONS_AND_IXPS: readonly CloudRegionOrIxp[] = [
  // AWS Regions
  {
    id: 'aws-us-east-1',
    name: 'AWS US East (N. Virginia)',
    code: 'us-east-1',
    category: 'aws',
    city: 'Ashburn, US',
    lat: 39.0438,
    lng: -77.4874,
  },
  {
    id: 'aws-us-west-2',
    name: 'AWS US West (Oregon)',
    code: 'us-west-2',
    category: 'aws',
    city: 'Boardman, US',
    lat: 45.8399,
    lng: -119.7006,
  },
  {
    id: 'aws-eu-west-1',
    name: 'AWS Europe (Ireland)',
    code: 'eu-west-1',
    category: 'aws',
    city: 'Dublin, IE',
    lat: 53.3498,
    lng: -6.2603,
  },
  {
    id: 'aws-eu-central-1',
    name: 'AWS Europe (Frankfurt)',
    code: 'eu-central-1',
    category: 'aws',
    city: 'Frankfurt, DE',
    lat: 50.1109,
    lng: 8.6821,
  },
  {
    id: 'aws-ap-northeast-1',
    name: 'AWS Asia Pacific (Tokyo)',
    code: 'ap-northeast-1',
    category: 'aws',
    city: 'Tokyo, JP',
    lat: 35.6762,
    lng: 139.6503,
  },
  {
    id: 'aws-ap-southeast-1',
    name: 'AWS Asia Pacific (Singapore)',
    code: 'ap-southeast-1',
    category: 'aws',
    city: 'Singapore, SG',
    lat: 1.3521,
    lng: 103.8198,
  },
  {
    id: 'aws-sa-east-1',
    name: 'AWS South America (São Paulo)',
    code: 'sa-east-1',
    category: 'aws',
    city: 'São Paulo, BR',
    lat: -23.5505,
    lng: -46.6333,
  },
  {
    id: 'aws-af-south-1',
    name: 'AWS Africa (Cape Town)',
    code: 'af-south-1',
    category: 'aws',
    city: 'Cape Town, ZA',
    lat: -33.9249,
    lng: 18.4241,
  },

  // GCP Regions
  {
    id: 'gcp-us-central1',
    name: 'GCP Iowa',
    code: 'us-central1',
    category: 'gcp',
    city: 'Council Bluffs, US',
    lat: 41.2619,
    lng: -95.8608,
  },
  {
    id: 'gcp-us-east4',
    name: 'GCP Northern Virginia',
    code: 'us-east4',
    category: 'gcp',
    city: 'Ashburn, US',
    lat: 39.0438,
    lng: -77.38,
  },
  {
    id: 'gcp-us-west1',
    name: 'GCP Oregon',
    code: 'us-west1',
    category: 'gcp',
    city: 'The Dalles, US',
    lat: 45.5946,
    lng: -121.1787,
  },
  {
    id: 'gcp-europe-west4',
    name: 'GCP Netherlands',
    code: 'europe-west4',
    category: 'gcp',
    city: 'Eemshaven, NL',
    lat: 53.4426,
    lng: 6.831,
  },
  {
    id: 'gcp-europe-west2',
    name: 'GCP London',
    code: 'europe-west2',
    category: 'gcp',
    city: 'London, GB',
    lat: 51.5074,
    lng: -0.1278,
  },
  {
    id: 'gcp-asia-northeast1',
    name: 'GCP Tokyo',
    code: 'asia-northeast1',
    category: 'gcp',
    city: 'Tokyo, JP',
    lat: 35.6895,
    lng: 139.77,
  },
  {
    id: 'gcp-asia-southeast1',
    name: 'GCP Singapore',
    code: 'asia-southeast1',
    category: 'gcp',
    city: 'Singapore, SG',
    lat: 1.3404,
    lng: 103.709,
  },

  // Azure Regions
  {
    id: 'azure-eastus',
    name: 'Azure East US',
    code: 'eastus',
    category: 'azure',
    city: 'Boydton, US',
    lat: 36.6676,
    lng: -78.3875,
  },
  {
    id: 'azure-westus2',
    name: 'Azure West US 2',
    code: 'westus2',
    category: 'azure',
    city: 'Quincy, US',
    lat: 47.2343,
    lng: -119.8526,
  },
  {
    id: 'azure-westeurope',
    name: 'Azure West Europe',
    code: 'westeurope',
    category: 'azure',
    city: 'Amsterdam, NL',
    lat: 52.3676,
    lng: 4.9041,
  },
  {
    id: 'azure-northeurope',
    name: 'Azure North Europe',
    code: 'northeurope',
    category: 'azure',
    city: 'Dublin, IE',
    lat: 53.42,
    lng: -6.4,
  },
  {
    id: 'azure-japaneast',
    name: 'Azure Japan East',
    code: 'japaneast',
    category: 'azure',
    city: 'Tokyo, JP',
    lat: 35.65,
    lng: 139.53,
  },
  {
    id: 'azure-southeastasia',
    name: 'Azure Southeast Asia',
    code: 'southeastasia',
    category: 'azure',
    city: 'Singapore, SG',
    lat: 1.29,
    lng: 103.85,
  },
  {
    id: 'azure-australiaeast',
    name: 'Azure Australia East',
    code: 'australiaeast',
    category: 'azure',
    city: 'Sydney, AU',
    lat: -33.8688,
    lng: 151.2093,
  },

  // Major Internet Exchange Points (IXPs)
  {
    id: 'ixp-decix-fra',
    name: 'DE-CIX Frankfurt',
    code: 'DE-CIX FRA',
    category: 'ixp',
    city: 'Frankfurt, DE',
    lat: 50.1163,
    lng: 8.73,
  },
  {
    id: 'ixp-amsix',
    name: 'AMS-IX Amsterdam',
    code: 'AMS-IX',
    category: 'ixp',
    city: 'Amsterdam, NL',
    lat: 52.35,
    lng: 4.95,
  },
  {
    id: 'ixp-linx',
    name: 'LINX London',
    code: 'LINX LON',
    category: 'ixp',
    city: 'London, GB',
    lat: 51.5117,
    lng: 0.005,
  },
  {
    id: 'ixp-equinix-ash',
    name: 'Equinix Ashburn',
    code: 'EQIX DC',
    category: 'ixp',
    city: 'Ashburn, US',
    lat: 39.016,
    lng: -77.458,
  },
  {
    id: 'ixp-equinix-sv',
    name: 'Equinix Silicon Valley',
    code: 'EQIX SV',
    category: 'ixp',
    city: 'San Jose, US',
    lat: 37.3861,
    lng: -121.97,
  },
  {
    id: 'ixp-equinix-ty',
    name: 'Equinix Tokyo',
    code: 'EQIX TY',
    category: 'ixp',
    city: 'Tokyo, JP',
    lat: 35.63,
    lng: 139.75,
  },
  {
    id: 'ixp-sgix',
    name: 'SGIX Singapore',
    code: 'SGIX',
    category: 'ixp',
    city: 'Singapore, SG',
    lat: 1.32,
    lng: 103.92,
  },
  {
    id: 'ixp-ixbr-gru',
    name: 'IX.br São Paulo',
    code: 'IX.br SP',
    category: 'ixp',
    city: 'São Paulo, BR',
    lat: -23.62,
    lng: -46.7,
  },
  {
    id: 'ixp-hkix',
    name: 'HKIX Hong Kong',
    code: 'HKIX',
    category: 'ixp',
    city: 'Hong Kong, HK',
    lat: 22.4196,
    lng: 114.2068,
  },
  {
    id: 'ixp-franceix',
    name: 'France-IX Paris',
    code: 'France-IX',
    category: 'ixp',
    city: 'Paris, FR',
    lat: 48.8566,
    lng: 2.3522,
  },
];

export interface SubmarineCable {
  id: string;
  name: string;
  route: string;
  /** Simplified `[lat, lng]` ocean waypoints matching `BorderPath`. */
  pnts: [number, number][];
}

/**
 * Curated major undersea fiber systems with simplified waypoints (134 vertices total)
 * to keep globe rendering lightweight at 60fps on desktop and mobile.
 */
export const SUBMARINE_CABLES: readonly SubmarineCable[] = [
  {
    id: 'marea',
    name: 'MAREA',
    route: 'Virginia Beach ↔ Bilbao',
    pnts: [
      [36.85, -75.98],
      [37.2, -68.0],
      [38.5, -52.0],
      [39.8, -36.0],
      [41.2, -21.0],
      [42.8, -10.0],
      [43.36, -2.99],
    ],
  },
  {
    id: 'grace-hopper',
    name: 'Grace Hopper',
    route: 'New York ↔ Bude / Bilbao',
    pnts: [
      [40.76, -72.9],
      [41.8, -62.0],
      [44.0, -45.0],
      [46.5, -28.0],
      [49.1, -13.0],
      [50.83, -4.55],
    ],
  },
  {
    id: 'dunant',
    name: 'Dunant',
    route: 'Virginia Beach ↔ Saint-Hilaire-de-Riez',
    pnts: [
      [36.85, -75.98],
      [38.0, -64.0],
      [40.5, -48.0],
      [43.0, -32.0],
      [45.3, -16.0],
      [46.72, -1.95],
    ],
  },
  {
    id: 'havfrue',
    name: 'Havfrue / AEC-2',
    route: 'Wall Township ↔ Blaabjerg',
    pnts: [
      [40.15, -74.03],
      [44.0, -60.0],
      [50.0, -44.0],
      [55.5, -28.0],
      [58.5, -14.0],
      [57.2, 2.0],
      [55.75, 8.21],
    ],
  },
  {
    id: 'faster',
    name: 'FASTER',
    route: 'Bandon ↔ Chikura',
    pnts: [
      [43.12, -124.41],
      [43.5, -138.0],
      [43.0, -155.0],
      [41.5, -172.0],
      [40.0, 172.0],
      [37.8, 156.0],
      [34.98, 139.96],
    ],
  },
  {
    id: 'unity',
    name: 'Unity / EAC-Pacific',
    route: 'Redondo Beach ↔ Chikura',
    pnts: [
      [33.85, -118.39],
      [34.5, -135.0],
      [35.0, -154.0],
      [34.8, -172.0],
      [34.5, 172.0],
      [34.7, 155.0],
      [34.98, 139.96],
    ],
  },
  {
    id: 'sjc',
    name: 'SJC (South-East Asia Japan)',
    route: 'Chikura ↔ Hong Kong ↔ Singapore',
    pnts: [
      [34.98, 139.96],
      [31.0, 133.5],
      [25.5, 126.5],
      [22.25, 114.2],
      [15.0, 114.0],
      [7.5, 108.5],
      [1.3, 103.9],
    ],
  },
  {
    id: 'sea-me-we-5',
    name: 'SEA-ME-WE 5',
    route: 'Marseille ↔ Suez ↔ Mumbai ↔ Singapore',
    pnts: [
      [43.3, 5.37],
      [38.0, 15.6],
      [34.0, 24.5],
      [31.2, 32.3],
      [20.5, 38.5],
      [12.8, 45.0],
      [16.0, 62.0],
      [11.5, 75.5],
      [6.0, 80.5],
      [5.5, 95.5],
      [1.3, 103.9],
    ],
  },
  {
    id: '2africa',
    name: '2Africa',
    route: 'London ↔ Lisbon ↔ Lagos ↔ Cape Town ↔ Mombasa ↔ Mumbai',
    pnts: [
      [50.83, -4.55],
      [43.5, -10.5],
      [38.7, -9.4],
      [28.0, -17.5],
      [14.7, -18.5],
      [5.5, -5.0],
      [3.5, 2.5],
      [-5.0, 9.5],
      [-18.0, 11.0],
      [-33.9, 18.4],
      [-30.0, 32.0],
      [-15.0, 42.0],
      [-4.05, 39.7],
      [11.5, 48.0],
      [19.0, 61.5],
      [19.07, 72.88],
    ],
  },
  {
    id: 'ellalink',
    name: 'EllaLink',
    route: 'Sines ↔ Fortaleza',
    pnts: [
      [37.95, -8.87],
      [31.0, -17.5],
      [21.0, -25.0],
      [9.5, -31.0],
      [1.5, -35.5],
      [-3.73, -38.52],
    ],
  },
  {
    id: 'sam-1',
    name: 'SAm-1',
    route: 'Miami ↔ Fortaleza ↔ São Paulo ↔ Valparaíso',
    pnts: [
      [25.77, -80.19],
      [18.5, -66.0],
      [10.0, -52.0],
      [-3.73, -38.52],
      [-12.9, -37.0],
      [-23.95, -45.5],
      [-35.0, -52.5],
      [-46.0, -64.0],
      [-54.8, -68.0],
      [-45.0, -76.5],
      [-33.05, -71.62],
    ],
  },
  {
    id: 'southern-cross-next',
    name: 'Southern Cross NEXT',
    route: 'Los Angeles ↔ Fiji ↔ Sydney',
    pnts: [
      [33.85, -118.39],
      [24.0, -138.0],
      [14.0, -158.0],
      [2.0, -171.0],
      [-10.5, -178.0],
      [-18.14, 178.44],
      [-27.0, 165.0],
      [-33.87, 151.28],
    ],
  },
  {
    id: 'equiano',
    name: 'Equiano',
    route: 'Lisbon ↔ Lagos ↔ Cape Town',
    pnts: [
      [38.72, -9.35],
      [30.0, -14.5],
      [19.5, -18.8],
      [9.5, -16.5],
      [2.5, -5.0],
      [5.0, 3.0],
      [-4.0, 9.0],
      [-16.0, 10.5],
      [-26.5, 13.5],
      [-33.92, 18.42],
    ],
  },
  {
    id: 'peace',
    name: 'PEACE',
    route: 'Marseille ↔ Mombasa ↔ Karachi',
    pnts: [
      [43.3, 5.37],
      [36.5, 18.0],
      [31.2, 32.3],
      [19.5, 39.2],
      [11.8, 46.5],
      [2.0, 48.0],
      [-4.05, 39.7],
      [8.0, 54.0],
      [17.5, 62.0],
      [24.86, 67.0],
    ],
  },
  {
    id: 'curie',
    name: 'Curie',
    route: 'Los Angeles ↔ Valparaíso',
    pnts: [
      [33.85, -118.39],
      [23.0, -112.0],
      [12.0, -98.0],
      [3.0, -86.0],
      [-10.0, -81.5],
      [-22.0, -76.0],
      [-33.05, -71.62],
    ],
  },
  {
    id: 'plcn',
    name: 'PLCN',
    route: 'El Segundo ↔ Luzon',
    pnts: [
      [33.92, -118.42],
      [30.0, -138.0],
      [26.0, -158.0],
      [22.5, -177.0],
      [20.5, 165.0],
      [19.5, 145.0],
      [18.2, 128.0],
      [15.8, 120.5],
    ],
  },
];

export interface BlastRadiusArc {
  severity: 'down' | 'degraded';
  sourceLabel: string;
  targetLabel: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
}

export const MAX_BLAST_RADIUS_ARCS = 24;

type InfraProviderKey =
  | 'cloudflare'
  | 'aws'
  | 'gcp'
  | 'dns'
  | 'github'
  | 'twilio'
  | 'vercel'
  | 'digitalocean'
  | 'azure';

const CORE_INFRA_PROVIDERS = new Set<InfraProviderKey>([
  'cloudflare',
  'aws',
  'gcp',
  'dns',
  'azure',
]);

/**
 * Known upstream -> downstream service relationships used to draw directed
 * blast-radius arcs when core infrastructure providers degrade or fail.
 */
const DEPENDENCY_MAP: Readonly<Record<InfraProviderKey, readonly string[]>> = {
  cloudflare: [
    'vercel',
    'github',
    'discord',
    'openai',
    'anthropic',
    'figma',
    'linear',
    'reddit',
    'slack',
    'zoom',
    'twilio',
  ],
  aws: [
    'vercel',
    'heroku',
    'slack',
    'github',
    'openai',
    'anthropic',
    'figma',
    'discord',
    'zoom',
    'twilio',
    'reddit',
    'linear',
  ],
  gcp: ['openai', 'anthropic', 'discord', 'linear', 'figma', 'slack', 'zoom'],
  dns: [
    'cloudflare',
    'aws',
    'gcp',
    'github',
    'vercel',
    'heroku',
    'slack',
    'openai',
    'anthropic',
    'discord',
    'zoom',
    'twilio',
    'reddit',
    'figma',
    'linear',
  ],
  azure: ['github', 'openai', 'slack', 'zoom', 'vercel'],
  github: ['vercel', 'heroku', 'linear', 'digitalocean'],
  twilio: ['slack', 'discord', 'zoom'],
  vercel: ['figma', 'linear'],
  digitalocean: ['heroku', 'vercel'],
};

const INFRA_PROVIDER_RULES: ReadonlyArray<{
  key: InfraProviderKey;
  patterns: ReadonlyArray<string | RegExp>;
}> = [
  { key: 'cloudflare', patterns: ['cloudflare', '1.1.1.1'] },
  { key: 'aws', patterns: [/\baws\b/, 'amazon', 'route53', 'route 53'] },
  { key: 'gcp', patterns: [/\bgcp\b/, 'google cloud', 'bigquery'] },
  { key: 'dns', patterns: [/\bdns\b/, 'nameserver'] },
  { key: 'azure', patterns: ['azure'] },
  { key: 'github', patterns: ['github'] },
  { key: 'twilio', patterns: ['twilio'] },
  { key: 'vercel', patterns: ['vercel'] },
  { key: 'digitalocean', patterns: ['digitalocean', 'digital ocean'] },
];

function matchesPattern(haystack: string, pattern: string | RegExp): boolean {
  return typeof pattern === 'string' ? haystack.includes(pattern) : pattern.test(haystack);
}

function matchInfraProvider(outage: GlobeOutagePoint): InfraProviderKey | null {
  const haystack = `${outage.service} ${outage.title} ${outage.platform}`.toLowerCase();
  const rule = INFRA_PROVIDER_RULES.find((entry) =>
    entry.patterns.some((pattern) => matchesPattern(haystack, pattern)),
  );
  return rule ? rule.key : null;
}

function matchesTargetKeyword(outage: GlobeOutagePoint, keyword: string): boolean {
  const haystack = `${outage.service} ${outage.title}`.toLowerCase();
  return haystack.includes(keyword);
}

function isValidCoordinatePair(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function isZeroDistance(a: GlobeOutagePoint, b: GlobeOutagePoint): boolean {
  return Math.abs(a.latitude - b.latitude) < 1e-4 && Math.abs(a.longitude - b.longitude) < 1e-4;
}

interface RankedSource {
  outage: GlobeOutagePoint;
  key: InfraProviderKey;
}

interface ArcAccumulator {
  arcs: BlastRadiusArc[];
  seenPairs: Set<string>;
}

function isAffectedOutage(outage: GlobeOutagePoint): boolean {
  const isImpacted = outage.status === 'down' || outage.status === 'degraded';
  return isImpacted && isValidCoordinatePair(outage.latitude, outage.longitude);
}

function rankInfraSources(affected: readonly GlobeOutagePoint[]): RankedSource[] {
  return affected
    .map((outage) => ({ outage, key: matchInfraProvider(outage) }))
    .filter((entry): entry is RankedSource => entry.key !== null)
    .sort((a, b) => {
      if (a.outage.status === b.outage.status) return 0;
      return a.outage.status === 'down' ? -1 : 1;
    });
}

function tryAddArc(acc: ArcAccumulator, source: GlobeOutagePoint, target: GlobeOutagePoint): void {
  if (acc.arcs.length >= MAX_BLAST_RADIUS_ARCS) return;
  if (source.markerId === target.markerId || isZeroDistance(source, target)) return;

  const pairKey = `${source.markerId}->${target.markerId}`;
  if (acc.seenPairs.has(pairKey)) return;
  acc.seenPairs.add(pairKey);

  acc.arcs.push({
    severity: source.status === 'down' ? 'down' : 'degraded',
    sourceLabel: source.title || source.service,
    targetLabel: target.title || target.service,
    startLat: source.latitude,
    startLng: source.longitude,
    endLat: target.latitude,
    endLng: target.longitude,
  });
}

function addDependencyArcsForSource(
  acc: ArcAccumulator,
  entry: RankedSource,
  affected: readonly GlobeOutagePoint[],
): void {
  const targetKeywords = DEPENDENCY_MAP[entry.key];
  for (const target of affected) {
    if (acc.arcs.length >= MAX_BLAST_RADIUS_ARCS) return;
    if (target.markerId === entry.outage.markerId) continue;
    if (targetKeywords.some((kw) => matchesTargetKeyword(target, kw))) {
      tryAddArc(acc, entry.outage, target);
    }
  }
}

function addCoreFanoutArcsForSource(
  acc: ArcAccumulator,
  entry: RankedSource,
  affected: readonly GlobeOutagePoint[],
): void {
  if (!CORE_INFRA_PROVIDERS.has(entry.key)) return;
  for (const target of affected) {
    if (acc.arcs.length >= MAX_BLAST_RADIUS_ARCS) return;
    if (target.markerId === entry.outage.markerId) continue;
    if (matchInfraProvider(target) === entry.key) continue;
    if (acc.seenPairs.has(`${target.markerId}->${entry.outage.markerId}`)) continue;
    tryAddArc(acc, entry.outage, target);
  }
}

/**
 * Computes directed blast-radius arcs from degraded/down infrastructure providers
 * to affected dependent services present in `outages`.
 */
export function buildBlastRadiusArcs(outages: readonly GlobeOutagePoint[]): BlastRadiusArc[] {
  const affected = outages.filter(isAffectedOutage);
  if (affected.length < 2) {
    return [];
  }

  // Prioritize `down` providers ahead of `degraded` providers so the cap keeps the highest severity arcs.
  const sources = rankInfraSources(affected);
  if (sources.length === 0) {
    return [];
  }

  const acc: ArcAccumulator = { arcs: [], seenPairs: new Set<string>() };
  // Pass 1: Explicit upstream -> downstream dependencies.
  for (const entry of sources) {
    if (acc.arcs.length >= MAX_BLAST_RADIUS_ARCS) break;
    addDependencyArcsForSource(acc, entry, affected);
  }
  // Pass 2: Core infrastructure fan-out to other impacted services.
  for (const entry of sources) {
    if (acc.arcs.length >= MAX_BLAST_RADIUS_ARCS) break;
    addCoreFanoutArcsForSource(acc, entry, affected);
  }
  return acc.arcs;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
