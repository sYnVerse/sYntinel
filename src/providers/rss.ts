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

function isValidCodePoint(code: number): boolean {
  return Number.isFinite(code) && code >= 0 && code <= 0x10ffff;
}

function decodeNumericEntity(digits: string, radix: number, fallback: string): string {
  const code = Number.parseInt(digits, radix);
  return isValidCodePoint(code) ? String.fromCodePoint(code) : fallback;
}

export function decodeXmlEntities(input: string): string {
  if (!input) return '';
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      return decodeNumericEntity(lower.slice(2), 16, match);
    }
    if (lower.startsWith('#')) {
      return decodeNumericEntity(lower.slice(1), 10, match);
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

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && text.charCodeAt(i) <= 32) {
    i++;
  }
  return i;
}

function isTagNameTerminator(text: string, index: number): boolean {
  const ch = text[index];
  return text.charCodeAt(index) <= 32 || ch === '/' || ch === '>';
}

function parseTagInfo(rawTag: string): { isClosing: boolean; name: string } {
  let start = skipWhitespace(rawTag, 0);
  const isClosing = rawTag[start] === '/';
  if (isClosing) {
    start = skipWhitespace(rawTag, start + 1);
  }
  let end = start;
  while (end < rawTag.length && !isTagNameTerminator(rawTag, end)) {
    end++;
  }
  return {
    isClosing,
    name: rawTag.slice(start, end).toLowerCase(),
  };
}

interface HtmlStripState {
  out: string;
  inTag: boolean;
  tagBuffer: string;
  skipTag: 'script' | 'style' | null;
}

function isRawTextTag(name: string): name is 'script' | 'style' {
  return name === 'script' || name === 'style';
}

function shouldEmitSpaceForTag(tag: { isClosing: boolean; name: string }): boolean {
  return tag.name === 'br' || (tag.isClosing && BLOCK_CLOSING_TAGS.has(tag.name));
}

function handleTagClose(state: HtmlStripState): void {
  const tag = parseTagInfo(state.tagBuffer);
  if (state.skipTag !== null) {
    if (tag.isClosing && tag.name === state.skipTag) {
      state.skipTag = null;
      state.out += ' ';
    }
  } else if (!tag.isClosing && isRawTextTag(tag.name)) {
    state.skipTag = tag.name;
  } else if (shouldEmitSpaceForTag(tag)) {
    state.out += ' ';
  }
  state.inTag = false;
  state.tagBuffer = '';
}

function consumeCharInTag(state: HtmlStripState, ch: string): void {
  if (ch === '>') {
    handleTagClose(state);
    return;
  }
  // Restart buffering on nested '<' so malformed markup cannot smuggle tags
  state.tagBuffer = ch === '<' ? '' : state.tagBuffer + ch;
}

/**
 * Linear, character-by-character HTML tag stripper (avoids HTML-filtering regexes).
 * Discards `<script>` and `<style>` blocks including their contents and inserts
 * spaces at `<br>` and block-closing tags.
 */
export function stripHtmlTags(input: string): string {
  if (!input) return '';

  const state: HtmlStripState = { out: '', inTag: false, tagBuffer: '', skipTag: null };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (state.inTag) {
      consumeCharInTag(state, ch);
      continue;
    }
    if (ch === '<') {
      state.inTag = true;
      state.tagBuffer = '';
    } else if (state.skipTag === null) {
      state.out += ch;
    }
  }

  return state.out.replace(/\s+/g, ' ').trim();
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
