import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PUBLIC_DIR = path.resolve('public');

const BUNDLE_FILES = [
  'favicon.svg',
  'favicon.ico',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-512-maskable.png',
  'safari-pinned-tab.svg',
  'manifest.webmanifest',
];

type UnfilterFn = (val: number, left: number, up: number, upLeft: number) => number;

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const merged = new Uint8Array(totalLength);
  let cursor = 0;
  for (const chunk of chunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return merged;
}

function extractIdatPayload(buf: Uint8Array): Uint8Array {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  let offset = 8;
  while (offset + 8 <= buf.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      buf[offset + 4],
      buf[offset + 5],
      buf[offset + 6],
      buf[offset + 7],
    );
    if (type === 'IDAT') {
      chunks.push(buf.subarray(offset + 8, offset + 8 + length));
      totalLength += length;
    }
    if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  return concatChunks(chunks, totalLength);
}

function paethPredictor(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) {
    return left;
  }
  return pb <= pc ? up : upLeft;
}

const ROW_UNFILTERS: Record<number, UnfilterFn> = {
  0: (val) => val,
  1: (val, left) => (val + left) & 0xff,
  2: (val, _left, up) => (val + up) & 0xff,
  3: (val, left, up) => (val + ((left + up) >> 1)) & 0xff,
  4: (val, left, up, upLeft) => (val + paethPredictor(left, up, upLeft)) & 0xff,
};

function unfilterRow(
  filter: number,
  rawRow: Uint8Array,
  outRow: Uint8Array,
  prevRow: Uint8Array | null,
): void {
  const unfilter = ROW_UNFILTERS[filter];
  if (!unfilter) {
    throw new Error(`Unsupported PNG filter type: ${filter}`);
  }
  for (let x = 0; x < outRow.length; x++) {
    const left = x >= 4 ? outRow[x - 4] : 0;
    const up = prevRow ? prevRow[x] : 0;
    const upLeft = prevRow && x >= 4 ? prevRow[x - 4] : 0;
    outRow[x] = unfilter(rawRow[x], left, up, upLeft);
  }
}

function decodePngRgba(filePath: string): { width: number; height: number; rgba: Uint8Array } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} PNG signature`).toBe(true);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const raw = zlib.inflateSync(extractIdatPayload(buf));
  const stride = width * 4;
  const rgba = new Uint8Array(height * stride);
  let prevRow: Uint8Array | null = null;
  for (let y = 0; y < height; y++) {
    const rawOffset = y * (stride + 1);
    const outRow = rgba.subarray(y * stride, (y + 1) * stride);
    unfilterRow(
      raw[rawOffset],
      raw.subarray(rawOffset + 1, rawOffset + 1 + stride),
      outRow,
      prevRow,
    );
    prevRow = outRow;
  }
  return { width, height, rgba };
}

function assertOpaqueFullBleed(fileName: string, expectedSize: number): void {
  const { width, height, rgba } = decodePngRgba(path.join(PUBLIC_DIR, fileName));
  expect(width, `${fileName} width`).toBe(expectedSize);
  expect(height, `${fileName} height`).toBe(expectedSize);
  let transparentPixels = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      transparentPixels++;
    }
  }
  expect(transparentPixels, `${fileName} non-opaque pixels`).toBe(0);
}

describe('sYntinel canonical brand bundle and SEO metadata', () => {
  it('ships all 10 canonical brand files without legacy favicon_io leftovers', () => {
    for (const file of BUNDLE_FILES) {
      expect(fs.existsSync(path.join(PUBLIC_DIR, file)), `missing public/${file}`).toBe(true);
    }
    expect(fs.existsSync(path.resolve('src/app/assets/favicon_io'))).toBe(false);
    assertOpaqueFullBleed('apple-touch-icon.png', 180);
    assertOpaqueFullBleed('icon-512-maskable.png', 512);
  });

  it('configures manifest.webmanifest with canonical colors, scope, maskable icon, and screenshots', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf-8'),
    ) as {
      id: string;
      name: string;
      short_name: string;
      theme_color: string;
      background_color: string;
      display: string;
      start_url: string;
      scope: string;
      description: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
      screenshots: Array<{
        src: string;
        sizes: string;
        type: string;
        form_factor?: string;
        label?: string;
      }>;
    };
    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('sYntinel');
    expect(manifest.short_name).toBe('sYntinel');
    expect(manifest.theme_color).toBe('#0B1021');
    expect(manifest.background_color).toBe('#0F172A');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.description.length).toBeGreaterThan(0);
    expect(manifest.icons.some((i) => i.src === '/icon-192.png?v=2' && i.sizes === '192x192')).toBe(
      true,
    );
    expect(
      manifest.icons.some(
        (i) => i.src === '/icon-512.png?v=2' && i.sizes === '512x512' && !i.purpose,
      ),
    ).toBe(true);
    expect(
      manifest.icons.some(
        (i) =>
          i.src === '/icon-512-maskable.png?v=2' &&
          i.sizes === '512x512' &&
          i.purpose === 'maskable',
      ),
    ).toBe(true);

    expect(Array.isArray(manifest.screenshots)).toBe(true);
    const wide = manifest.screenshots.find((s) => s.form_factor === 'wide');
    const narrow = manifest.screenshots.find((s) => s.form_factor === 'narrow');
    expect(wide).toBeDefined();
    expect(narrow).toBeDefined();

    const dimensions = manifest.screenshots.map((screenshot) => {
      expect(screenshot.type).toBe('image/png');
      const relativePath = screenshot.src.split('?')[0].replace(/^\//, '');
      const fullPath = path.join(PUBLIC_DIR, relativePath);
      expect(fs.existsSync(fullPath), `missing screenshot public/${relativePath}`).toBe(true);

      const buf = fs.readFileSync(fullPath);
      expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${relativePath} PNG signature`).toBe(true);
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      expect(screenshot.sizes, `${relativePath} declared sizes`).toBe(`${width}x${height}`);
      return { formFactor: screenshot.form_factor, width, height };
    });

    const wideDim = dimensions.find((d) => d.formFactor === 'wide')!;
    const narrowDim = dimensions.find((d) => d.formFactor === 'narrow')!;
    expect(wideDim.width).toBeGreaterThan(wideDim.height);
    expect(narrowDim.height).toBeGreaterThan(narrowDim.width);
  });

  it('wires canonical head tags and valid WebApplication JSON-LD in src/index.html', () => {
    const html = fs.readFileSync(path.resolve('src/index.html'), 'utf-8');
    const expectedTags = [
      /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg\?v=2"\s*\/?>/,
      /<link rel="icon" href="\/favicon\.ico\?v=2" sizes="any"\s*\/?>/,
      /<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon-32x32\.png\?v=2"\s*\/?>/,
      /<link rel="icon" type="image\/png" sizes="16x16" href="\/favicon-16x16\.png\?v=2"\s*\/?>/,
      /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png\?v=2"\s*\/?>/,
      /<link rel="mask-icon" href="\/safari-pinned-tab\.svg\?v=2" color="#2563EB"\s*\/?>/,
      /<link rel="manifest" href="\/manifest\.webmanifest\?v=2"\s*\/?>/,
      /<meta name="theme-color" content="#0B1021"\s*\/?>/,
    ];
    for (const pattern of expectedTags) {
      expect(html).toMatch(pattern);
    }

    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).toBeTruthy();
    const ldJson = JSON.parse(match![1]) as { '@type': string; url: string; name: string };
    expect(ldJson['@type']).toBe('WebApplication');
    expect(ldJson.name).toBe('sYntinel');
    expect(ldJson.url).toBe('https://syntinel.christran.io/');
  });
});
