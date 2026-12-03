import { unzipSync, strFromU8 } from 'fflate';
import type { Theme, ThemeFile } from './types';

const THEME_DIRS = ['assets', 'blocks', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates'];
const TEXT_EXT = /\.(liquid|json|js|mjs|css|scss|svg|txt|md|html)$/i;

/** Limits that keep a malicious or broken zip from exhausting memory. */
export const LIMITS = {
  /** Largest single text file we inflate and read. */
  maxTextFile: 8 * 1024 * 1024,
  /** Total bytes of text we inflate across the theme. */
  maxTotalText: 96 * 1024 * 1024,
  /** Most files we look at. Real themes have a few hundred. */
  maxFiles: 5000,
};

/** Paths that could escape a folder when written to disk ("zip slip"). */
export function isUnsafePath(path: string): boolean {
  return path.includes('\\') || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some((seg) => seg === '..' || seg === '.');
}

/**
 * Shopify theme zips sometimes wrap everything in one top-level folder
 * (GitHub downloads do, Shopify admin downloads do not). Find the folder
 * that holds layout/theme.liquid or the standard theme folders and strip it.
 */
export function findThemeRoot(paths: string[]): string {
  const layout = paths.find((p) => /(^|\/)layout\/theme(\.[a-z0-9-]+)?\.liquid$/i.test(p));
  if (layout) return layout.slice(0, layout.toLowerCase().lastIndexOf('layout/'));
  for (const p of paths) {
    const parts = p.split('/');
    const i = parts.findIndex((seg) => THEME_DIRS.includes(seg));
    if (i >= 0) return parts.slice(0, i).join('/') + (i > 0 ? '/' : '');
  }
  return '';
}

interface Entry {
  bytes?: Uint8Array;
  /** Size when the bytes were not inflated (binary or over the limit). */
  size: number;
}

function buildTheme(name: string, entries: Record<string, Entry>): Theme {
  const paths = Object.keys(entries).filter((p) => !p.endsWith('/') && !p.includes('__MACOSX/') && !isUnsafePath(p));
  const root = findThemeRoot(paths);
  const files = new Map<string, ThemeFile>();
  for (const full of paths) {
    if (files.size >= LIMITS.maxFiles) break;
    if (root && !full.startsWith(root)) continue;
    const path = full.slice(root.length);
    if (!THEME_DIRS.includes(path.split('/')[0]) || !path.includes('/')) continue;
    const { bytes, size } = entries[full];
    const binary = !TEXT_EXT.test(path) || !bytes;
    files.set(path, { path, size, binary, text: binary ? '' : strFromU8(bytes) });
  }
  return { name, files };
}

export function themeFromEntries(name: string, entries: Record<string, Uint8Array>): Theme {
  const wrapped: Record<string, Entry> = {};
  for (const [p, bytes] of Object.entries(entries)) {
    wrapped[p] = bytes.length > LIMITS.maxTextFile ? { size: bytes.length } : { bytes, size: bytes.length };
  }
  return buildTheme(name, wrapped);
}

/**
 * Read a theme zip. Only text files inside theme folders are inflated, each
 * under a size limit; binary files are recorded by size without inflating.
 */
export function themeFromZip(name: string, zip: Uint8Array): Theme {
  const sizes: Record<string, number> = {};
  let budget = LIMITS.maxTotalText;
  const inflated = unzipSync(zip, {
    filter: (f) => {
      const inThemeDir = f.name.split('/').some((seg) => THEME_DIRS.includes(seg));
      if (!inThemeDir || isUnsafePath(f.name) || f.name.endsWith('/')) return false;
      sizes[f.name] = f.originalSize;
      if (!TEXT_EXT.test(f.name) || f.originalSize > LIMITS.maxTextFile || f.originalSize > budget) return false;
      budget -= f.originalSize;
      return true;
    },
  });
  const entries: Record<string, Entry> = {};
  for (const [p, size] of Object.entries(sizes)) entries[p] = inflated[p] ? { bytes: inflated[p], size: inflated[p].length } : { size };
  return buildTheme(name, entries);
}

export function themeFromText(name: string, texts: Record<string, string>): Theme {
  const files = new Map<string, ThemeFile>();
  for (const [path, text] of Object.entries(texts)) {
    files.set(path, { path, text, size: new TextEncoder().encode(text).length, binary: false });
  }
  return { name, files };
}

export function filesIn(theme: Theme, dir: string, ext?: string): ThemeFile[] {
  const out: ThemeFile[] = [];
  for (const f of theme.files.values()) {
    if (f.path.startsWith(dir + '/') && (!ext || f.path.endsWith(ext))) out.push(f);
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function liquidFiles(theme: Theme): ThemeFile[] {
  return [...theme.files.values()].filter((f) => f.path.endsWith('.liquid')).sort((a, b) => a.path.localeCompare(b.path));
}

let lineCache: { text: string; starts: number[] } | undefined;

/** 1-based line number of a character offset (binary search over cached line starts). */
export function lineAt(text: string, index: number): number {
  if (lineCache?.text !== text) {
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    lineCache = { text, starts };
  }
  const { starts } = lineCache;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export function excerptAt(text: string, index: number, max = 140): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  let end = text.indexOf('\n', index);
  if (end < 0) end = text.length;
  let line = text.slice(start, Math.min(end, start + max * 4)).trim();
  // A tag split over several lines ("<button" + attributes below): join a few lines so the excerpt says something.
  for (let n = 0; n < 4 && line.length < 40 && end < text.length; n++) {
    const next = text.indexOf('\n', end + 1);
    const piece = text.slice(end + 1, next < 0 ? text.length : next).trim();
    end = next < 0 ? text.length : next;
    if (piece) line += ' ' + piece;
    if (/>\s*$/.test(piece)) break;
  }
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

/** Parse JSON, allowing the comments and trailing commas Shopify's own files use. */
export function parseJsonLoose(text: string): unknown {
  return JSON.parse(stripJsonComments(text.replace(/^﻿/, '')));
}

/** Remove block and line comments and trailing commas outside strings. */
export function stripJsonComments(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else {
      out += c;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

// ---------- Liquid tag scanning (linear time, no backtracking regexes) ----------

export interface RawTag {
  /** Offset of "{%". */
  start: number;
  /** Offset just after "%}". */
  end: number;
  /** Inner text between the delimiters, whitespace-control dashes removed. */
  inner: string;
  innerStart: number;
}

/** Every {% ... %} tag in order. An unclosed "{%" ends the scan. */
export function scanTags(text: string): RawTag[] {
  const out: RawTag[] = [];
  let i = text.indexOf('{%');
  while (i >= 0) {
    const close = text.indexOf('%}', i + 2);
    if (close < 0) break;
    let a = i + 2;
    let b = close;
    if (text[a] === '-') a++;
    if (b > a && text[b - 1] === '-') b--;
    out.push({ start: i, end: close + 2, inner: text.slice(a, b), innerStart: a });
    i = text.indexOf('{%', close + 2);
  }
  return out;
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

/**
 * Blank out the bodies of the named Liquid blocks (and inline {% # %} comments),
 * keeping every offset and line number intact.
 */
export function maskLiquidBlocks(text: string, names: string[]): string {
  const ranges: [number, number][] = [];
  let open: { name: string; start: number } | null = null;
  for (const tag of scanTags(text)) {
    const word = tag.inner.trim().split(/\s+/)[0] ?? '';
    if (open) {
      if (word === 'end' + open.name) {
        ranges.push([open.start, tag.end]);
        open = null;
      }
    } else if (names.includes(word)) {
      open = { name: word, start: tag.start };
    } else if (word.startsWith('#')) {
      ranges.push([tag.start, tag.end]);
    }
  }
  if (open) ranges.push([open.start, text.length]);
  if (!ranges.length) return text;
  let out = '';
  let last = 0;
  for (const [a, b] of ranges) {
    out += text.slice(last, a) + blank(text.slice(a, b));
    last = b;
  }
  return out + text.slice(last);
}

/** Blank out {% comment %}, {% doc %} and {% raw %} bodies and inline {% # %} comments. */
export function maskComments(text: string): string {
  return maskLiquidBlocks(text, ['comment', 'doc', 'raw']);
}

/** Blank out HTML between an opening and closing marker, e.g. <script>…</script>. */
function maskBetween(text: string, open: RegExp, close: string): string {
  const lower = text.toLowerCase();
  let out = '';
  let last = 0;
  const re = new RegExp(open.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const endAt = lower.indexOf(close, m.index + m[0].length);
    const stop = endAt < 0 ? text.length : endAt + close.length;
    out += text.slice(last, m.index) + blank(text.slice(m.index, stop));
    last = stop;
    re.lastIndex = stop;
    if (endAt < 0) break;
  }
  return out + text.slice(last);
}

/**
 * Keep only real storefront markup: blank Liquid comments, doc, raw, schema,
 * javascript and stylesheet blocks, plus HTML comments, <script> and <style>.
 */
export function maskNonMarkup(text: string): string {
  let t = maskLiquidBlocks(text, ['comment', 'doc', 'raw', 'schema', 'javascript', 'stylesheet']);
  t = maskBetween(t, /<!--/, '-->');
  t = maskBetween(t, /<script\b/, '</script>');
  t = maskBetween(t, /<style\b/, '</style>');
  return t;
}

export interface SchemaBlock {
  json: unknown;
  /** Offset of the JSON body inside the file. */
  offset: number;
  error?: string;
}

/** Extract and parse the {% schema %} JSON of a section or block file (ignoring commented-out schemas). */
export function readSchema(file: ThemeFile): SchemaBlock | undefined {
  const tags = scanTags(maskLiquidBlocks(file.text, ['comment', 'doc', 'raw']));
  const open = tags.findIndex((t) => t.inner.trim() === 'schema');
  if (open < 0) return undefined;
  const close = tags.findIndex((t, i) => i > open && t.inner.trim() === 'endschema');
  if (close < 0) return { json: undefined, offset: tags[open].end, error: 'The {% schema %} tag is never closed.' };
  const offset = tags[open].end;
  const body = file.text.slice(offset, tags[close].start);
  try {
    return { json: parseJsonLoose(body), offset };
  } catch (e) {
    return { json: undefined, offset, error: (e as Error).message };
  }
}

/** True for a plain JSON object (not an array, string, number or null). */
export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
