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

function unfilterByte(
  filter: number,
  val: number,
  left: number,
  up: number,
  upLeft: number,
): number {
  if (filter === 1) {
    return (val + left) & 0xff;
  }
  if (filter === 2) {
    return (val + up) & 0xff;
  }
  if (filter === 3) {
    return (val + ((left + up) >> 1)) & 0xff;
  }
  if (filter === 4) {
    return (val + paethPredictor(left, up, upLeft)) & 0xff;
  }
  return val;
}

function readPngRgba(filePath: string): { width: number; height: number; rgba: Buffer } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} PNG signature`).toBe(true);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') {
      idatChunks.push(buf.subarray(offset + 8, offset + 8 + length));
    }
    if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const rgba = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[y * stride + x - 4] : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= 4 ? rgba[(y - 1) * stride + x - 4] : 0;
      rgba[y * stride + x] = unfilterByte(filter, raw[rowStart + x], left, up, upLeft);
    }
  }
  return { width, height, rgba };
}

function assertOpaqueFullBleed(fileName: string, expectedSize: number): void {
  const { width, height, rgba } = readPngRgba(path.join(PUBLIC_DIR, fileName));
  expect(width, `${fileName} width`).toBe(expectedSize);
  expect(height, `${fileName} height`).toBe(expectedSize);
  for (let i = 3; i < rgba.length; i += 4) {
    expect(rgba[i], `${fileName} alpha byte ${i}`).toBe(255);
  }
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

  it('configures manifest.webmanifest with canonical colors and maskable icon', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf-8'),
    ) as {
      name: string;
      short_name: string;
      theme_color: string;
      background_color: string;
      display: string;
      start_url: string;
      description: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.name).toBe('sYntinel');
    expect(manifest.short_name).toBe('sYntinel');
    expect(manifest.theme_color).toBe('#0B1021');
    expect(manifest.background_color).toBe('#0F172A');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.description.length).toBeGreaterThan(0);
    expect(manifest.icons.some((i) => i.src === '/icon-192.png' && i.sizes === '192x192')).toBe(
      true,
    );
    expect(
      manifest.icons.some((i) => i.src === '/icon-512.png' && i.sizes === '512x512' && !i.purpose),
    ).toBe(true);
    expect(
      manifest.icons.some(
        (i) =>
          i.src === '/icon-512-maskable.png' &&
          i.sizes === '512x512' &&
          i.purpose === 'maskable',
      ),
    ).toBe(true);
  });

  it('wires canonical head tags and valid WebApplication JSON-LD in src/index.html', () => {
    const html = fs.readFileSync(path.resolve('src/index.html'), 'utf-8');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
    expect(html).toContain('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">');
    expect(html).toContain('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">');
    expect(html).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">');
    expect(html).toContain('<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#2563EB">');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(html).toContain('<meta name="theme-color" content="#0B1021">');

    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).toBeTruthy();
    const ldJson = JSON.parse(match![1]) as { '@type': string; url: string; name: string };
    expect(ldJson['@type']).toBe('WebApplication');
    expect(ldJson.name).toBe('sYntinel');
    expect(ldJson.url).toBe('https://syntinel.christran.io/');
  });
});
