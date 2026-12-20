import { describe, expect, it } from 'vitest';
import {
  AZURE_REGION_COORDS,
  AZURE_STATUS_PAGE_URL,
  parseAzureRss,
} from './azure-status';
import { decodeXmlEntities, parseRssFeed, stripHtmlTags } from './rss';

describe('parseRssFeed helpers', () => {
  it('decodes named and numeric XML/HTML entities and strips HTML tags', () => {
    expect(decodeXmlEntities('A &amp; B &lt;tag&gt; &quot;hi&quot; &#39;ok&#39; &#x21;')).toBe(
      `A & B <tag> "hi" 'ok' !`,
    );
    expect(stripHtmlTags('<p>Hello <b>World</b></p><br/><script>alert(1)</script>')).toBe(
      'Hello World',
    );
  });

  it('handles script/style closing whitespace, nested tags, and block spacing linearly', () => {
    expect(stripHtmlTags('Before<script type="text/javascript">alert(1)</script >After')).toBe(
      'Before After',
    );
    expect(stripHtmlTags('Top<style>body { color: red; }</style \t>Bottom')).toBe(
      'Top Bottom',
    );
    expect(stripHtmlTags('Safe<scr<script>ipt>alert(1)</script>End')).toBe('Safe End');
    expect(stripHtmlTags('<h1>Title</h1><p>One</p><br><div>Two</div><li>Three</li>')).toBe(
      'Title One Two Three',
    );
    expect(stripHtmlTags('Text with <b>unclosed')).toBe('Text with unclosed');
    expect(stripHtmlTags('Text with <b unclosed')).toBe('Text with');
  });

  it('returns null for malformed or non-RSS inputs', () => {
    expect(parseRssFeed('')).toBeNull();
    expect(parseRssFeed('<root><not-a-channel /></root>')).toBeNull();
    expect(parseRssFeed('<rss><channel><title>Unclosed')).toBeNull();
  });
});

describe('parseAzureRss', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('emits 3 healthy Azure anchor regions when the channel has zero items', () => {
    const emptyRss = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0">
        <channel>
          <title>Azure Status</title>
          <link>https://azure.status.microsoft/en-us/status</link>
          <description>Azure Status</description>
          <lastBuildDate>Sun, 20 Dec 2026 11:55:00 GMT</lastBuildDate>
        </channel>
      </rss>`;

    const out = parseAzureRss(emptyRss, fixedNow, 110);
    expect(out.length).toBe(3);
    expect(out.map((item) => item.id)).toEqual([
      'azure-anchor-east-us',
      'azure-anchor-west-europe',
      'azure-anchor-southeast-asia',
    ]);
    for (const item of out) {
      expect(item.status).toBe('up');
      expect(item.platform).toBe('azure');
      expect(item.service).toBe('microsoftazure');
      expect(item.link).toBe(AZURE_STATUS_PAGE_URL);
      expect(item.latencyMs).toBe(110);
      expect(item.timestamp).toBe(Date.parse('Sun, 20 Dec 2026 11:55:00 GMT'));
      expect(item.thumbnail).toContain('thesvg@main/public/icons/azure/default.svg');
    }
  });

  it('parses populated RSS items with CDATA, HTML stripping, severity inference, and region geolocation', () => {
    const populatedRss = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0">
        <channel>
          <title>Azure Status</title>
          <lastBuildDate>Sun, 20 Dec 2026 11:55:00 GMT</lastBuildDate>
          <item>
            <title><![CDATA[Service outage in West Europe]]></title>
            <description><![CDATA[<p>Virtual Machines are <strong>unavailable</strong> &amp; experiencing connectivity drops in West Europe.</p>]]></description>
            <pubDate>Sun, 20 Dec 2026 11:40:00 GMT</pubDate>
            <link>https://azure.status.microsoft/en-us/status#west-eu-1</link>
            <guid>azure-west-eu-1</guid>
            <category>Virtual Machines</category>
          </item>
          <item>
            <title>Elevated latency for App Service in Paris</title>
            <description>Some customers in &quot;Paris&quot; may experience slower responses.</description>
            <pubDate>Sun, 20 Dec 2026 11:45:00 GMT</pubDate>
            <link>https://azure.status.microsoft/en-us/status#paris-1</link>
            <guid>azure-paris-1</guid>
          </item>
          <item>
            <title>Intermittent telemetry delays</title>
            <description>Investigating delayed metrics globally.</description>
            <link>not-a-valid-url</link>
          </item>
        </channel>
      </rss>`;

    const out = parseAzureRss(populatedRss, fixedNow, 145);
    expect(out.length).toBe(3);

    const westEu = out.find((item) => item.id === 'azure-azure-west-eu-1')!;
    expect(westEu.status).toBe('down');
    expect(westEu.description).toBe(
      'Virtual Machines are unavailable & experiencing connectivity drops in West Europe.',
    );
    expect(westEu.link).toBe('https://azure.status.microsoft/en-us/status#west-eu-1');
    expect(westEu.timestamp).toBe(Date.parse('Sun, 20 Dec 2026 11:40:00 GMT'));
    expect(
      Math.abs(westEu.latitude - AZURE_REGION_COORDS['west europe'].latitude),
    ).toBeLessThan(0.5);

    const paris = out.find((item) => item.id === 'azure-azure-paris-1')!;
    expect(paris.status).toBe('degraded');
    expect(paris.description).toBe('Some customers in "Paris" may experience slower responses.');
    expect(Math.abs(paris.latitude - 48.8566)).toBeLessThan(0.5);
    expect(Math.abs(paris.longitude - 2.3522)).toBeLessThan(0.5);

    const fallback = out[2];
    expect(fallback.status).toBe('degraded');
    expect(fallback.link).toBe(AZURE_STATUS_PAGE_URL);
    expect(fallback.timestamp).toBe(Date.parse('Sun, 20 Dec 2026 11:55:00 GMT'));
    // Falls back deterministically near Redmond HQ
    expect(Math.abs(fallback.latitude - 47.6740)).toBeLessThan(0.5);
    expect(Math.abs(fallback.longitude - -122.1215)).toBeLessThan(0.5);
  });

  it('returns an empty array for malformed XML or non-string payloads', () => {
    expect(parseAzureRss(null, fixedNow)).toEqual([]);
    expect(parseAzureRss(undefined, fixedNow)).toEqual([]);
    expect(parseAzureRss('<broken><xml', fixedNow)).toEqual([]);
    expect(parseAzureRss('not xml at all', fixedNow)).toEqual([]);
  });
});
