export interface RssItem {
  title: string;
  description: string;
  pubDate: string;
  link: string;
  guid: string;
  categories: string[];
}

export interface RssChannel {
  title: string;
  link: string;
  description: string;
  lastBuildDate: string;
  items: RssItem[];
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeXmlEntities(input: string): string {
  if (!input) return '';
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return match;
  });
}

function unwrapCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

const BLOCK_CLOSING_TAGS = new Set([
  'p',
  'div',
  'li',
  'tr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

function parseTagInfo(rawTag: string): { isClosing: boolean; name: string } {
  let start = 0;
  while (start < rawTag.length && rawTag.charCodeAt(start) <= 32) {
    start++;
  }
  let isClosing = false;
  if (rawTag[start] === '/') {
    isClosing = true;
    start++;
    while (start < rawTag.length && rawTag.charCodeAt(start) <= 32) {
      start++;
    }
  }
  let end = start;
  while (end < rawTag.length) {
    const ch = rawTag[end];
    if (rawTag.charCodeAt(end) <= 32 || ch === '/' || ch === '>') {
      break;
    }
    end++;
  }
  return {
    isClosing,
    name: rawTag.slice(start, end).toLowerCase(),
  };
}

/**
 * Linear, character-by-character HTML tag stripper (avoids HTML-filtering regexes).
 * Discards `<script>` and `<style>` blocks including their contents and inserts
 * spaces at `<br>` and block-closing tags.
 */
export function stripHtmlTags(input: string): string {
  if (!input) return '';

  let out = '';
  let inTag = false;
  let tagBuffer = '';
  let skipTag: 'script' | 'style' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inTag) {
      if (ch === '>') {
        const { isClosing, name } = parseTagInfo(tagBuffer);
        if (skipTag !== null) {
          if (isClosing && name === skipTag) {
            skipTag = null;
            out += ' ';
          }
        } else if (!isClosing && (name === 'script' || name === 'style')) {
          skipTag = name;
        } else if (name === 'br' || (isClosing && BLOCK_CLOSING_TAGS.has(name))) {
          out += ' ';
        }
        inTag = false;
        tagBuffer = '';
      } else if (ch === '<') {
        // Restart buffering on nested '<' so malformed markup cannot smuggle tags
        tagBuffer = '';
      } else {
        tagBuffer += ch;
      }
      continue;
    }

    if (ch === '<') {
      inTag = true;
      tagBuffer = '';
      continue;
    }

    if (skipTag === null) {
      out += ch;
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

function extractRawTagValues(xml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const unwrapped = unwrapCdata(match[1]);
    values.push(decodeXmlEntities(unwrapped).trim());
  }
  return values;
}

function extractFirstTagValue(xml: string, tagName: string): string {
  const values = extractRawTagValues(xml, tagName);
  return values.length > 0 ? values[0] : '';
}

/**
 * Lightweight, zero-dependency RSS 2.0 XML parser safe for Cloudflare Workers
 * (no DOMParser dependency). Returns null for malformed or non-RSS inputs.
 */
export function parseRssFeed(xml: string): RssChannel | null {
  if (typeof xml !== 'string') return null;
  const trimmed = xml.trim();
  if (!trimmed) return null;

  const channelMatch = trimmed.match(/<channel(?:\s[^>]*)?>([\s\S]*?)<\/channel>/i);
  if (!channelMatch) return null;

  const channelBody = channelMatch[1];
  const itemMatches = channelBody.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? [];
  const channelHeader = channelBody.replace(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi, '');

  const items: RssItem[] = itemMatches.map((itemXml) => {
    const inner = itemXml.replace(/^<item(?:\s[^>]*)?>/i, '').replace(/<\/item>$/i, '');
    return {
      title: stripHtmlTags(extractFirstTagValue(inner, 'title')),
      description: stripHtmlTags(extractFirstTagValue(inner, 'description')),
      pubDate: extractFirstTagValue(inner, 'pubDate'),
      link: extractFirstTagValue(inner, 'link'),
      guid: extractFirstTagValue(inner, 'guid'),
      categories: extractRawTagValues(inner, 'category')
        .map((c) => stripHtmlTags(c))
        .filter((c) => c.length > 0),
    };
  });

  return {
    title: stripHtmlTags(extractFirstTagValue(channelHeader, 'title')),
    link: extractFirstTagValue(channelHeader, 'link'),
    description: stripHtmlTags(extractFirstTagValue(channelHeader, 'description')),
    lastBuildDate: extractFirstTagValue(channelHeader, 'lastBuildDate'),
    items,
  };
}
