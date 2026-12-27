import { describe, expect, it } from 'vitest';
import {
  AWS_REGION_COORDS,
  AWS_STATUS_PAGE_URL,
  decodeAwsEventsBuffer,
  parseAwsEvents,
} from './aws-status';

function encodeUtf16Le(text: string, includeBom = true): ArrayBuffer {
  const offset = includeBom ? 1 : 0;
  const buf = new ArrayBuffer((text.length + offset) * 2);
  const view = new DataView(buf);
  if (includeBom) {
    view.setUint16(0, 0xfeff, true);
  }
  for (let i = 0; i < text.length; i++) {
    view.setUint16((i + offset) * 2, text.charCodeAt(i), true);
  }
  return buf;
}

describe('decodeAwsEventsBuffer', () => {
  it('decodes UTF-16LE JSON buffers with BOM and content-type header', () => {
    const sample = [{ arn: 'arn:aws:health:us-east-1::event/EC2/1', status: '3' }];
    const buf = encodeUtf16Le(JSON.stringify(sample), true);
    expect(decodeAwsEventsBuffer(buf, 'application/json;charset=utf-16')).toEqual(sample);
    expect(
      decodeAwsEventsBuffer(
        encodeUtf16Le(JSON.stringify(sample), false),
        'application/json;charset=utf-16',
      ),
    ).toEqual(sample);
  });

  it('falls back to UTF-8 decoding when no UTF-16 BOM or charset is present', () => {
    const sample = [{ arn: 'arn:aws:health:eu-west-1::event/S3/2', status: '0' }];
    const utf8 = new TextEncoder().encode(JSON.stringify(sample)).buffer;
    expect(decodeAwsEventsBuffer(utf8, 'application/json')).toEqual(sample);
  });
});

describe('parseAwsEvents', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('emits 3 healthy AWS anchor regions when no active events exist', () => {
    const resolvedOnly = [
      {
        arn: 'arn:aws:health:us-east-1::event/EC2/resolved-1',
        status: '0',
        service_name: 'Amazon EC2',
        summary: 'Resolved issue.',
      },
    ];

    for (const payload of [[], resolvedOnly]) {
      const out = parseAwsEvents(payload, fixedNow, 92);
      expect(out.length).toBe(3);
      expect(out.map((item) => item.id)).toEqual([
        'aws-anchor-us-east-1',
        'aws-anchor-eu-west-1',
        'aws-anchor-ap-northeast-1',
      ]);
      for (const item of out) {
        expect(item.status).toBe('up');
        expect(item.platform).toBe('aws');
        expect(item.service).toBe('amazonaws');
        expect(item.link).toBe(AWS_STATUS_PAGE_URL);
        expect(item.latencyMs).toBe(92);
        expect(item.timestamp).toBe(fixedNow);
        expect(item.thumbnail).toContain('thesvg@main/public/icons/aws/default.svg');
      }
    }
  });

  it('maps active events by severity and AWS region coordinates from arn / region_name', () => {
    const epochSeconds = Math.floor(Date.parse('2026-12-20T11:30:00Z') / 1000);
    const events = [
      {
        arn: 'arn:aws:health:me-central-1::event/EC2/outage-1',
        date: epochSeconds,
        region_name: 'Middle East (UAE)',
        status: '3',
        service: 'EC2',
        service_name: 'Amazon EC2',
        summary: 'Increased API error rates.',
        event_log: [{ timestamp: epochSeconds + 60, message: 'Major outage impacting launches.' }],
      },
      {
        arn: 'arn:aws:health:global::event/IAM/deg-1',
        region_name: 'Global',
        status: '2',
        service_name: 'AWS IAM',
        summary: 'Delayed role propagation in Tokyo.',
      },
      {
        arn: 'arn:aws:health:eu-central-1::event/RDS/info-1',
        status: '1',
        service_name: 'Amazon RDS',
        summary: 'Informational degradation.',
      },
    ];

    const out = parseAwsEvents(events, fixedNow, 180);
    expect(out.length).toBe(3);

    const uae = out[0];
    expect(uae.status).toBe('down');
    expect(uae.title).toBe('AWS Amazon EC2 (me-central-1)');
    expect(uae.description).toBe('Major outage impacting launches.');
    expect(uae.timestamp).toBe((epochSeconds + 60) * 1000);
    expect(Math.abs(uae.latitude - AWS_REGION_COORDS['me-central-1'].latitude)).toBeLessThan(0.5);

    const globalTokyo = out[1];
    expect(globalTokyo.status).toBe('degraded');
    expect(Math.abs(globalTokyo.latitude - 35.6762)).toBeLessThan(0.5);

    const frankfurt = out[2];
    expect(frankfurt.status).toBe('degraded');
    expect(Math.abs(frankfurt.latitude - AWS_REGION_COORDS['eu-central-1'].latitude)).toBeLessThan(
      0.5,
    );
  });

  it('returns an empty array for malformed non-array payloads', () => {
    expect(parseAwsEvents(null, fixedNow)).toEqual([]);
    expect(parseAwsEvents(undefined, fixedNow)).toEqual([]);
    expect(parseAwsEvents({}, fixedNow)).toEqual([]);
    expect(parseAwsEvents('bad', fixedNow)).toEqual([]);
  });
});
