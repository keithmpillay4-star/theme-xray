import type { CheckInfo, Finding, Theme } from '../types';
import { excerptAt, lineAt, liquidFiles, maskNonMarkup, scanTags } from '../theme';
import type { CheckResult } from './index';

export const info: CheckInfo[] = [
  {
    id: 'img-missing-alt',
    category: 'accessibility',
    title: 'Image with no alt attribute',
    why: 'Screen readers read out the file name of an image with no alt text. Decorative images still need alt="" so they are skipped.',
    fix: 'Add alt="{{ image.alt | escape }}" for content images, or alt="" for decorative ones. The image_tag filter adds alt for you.',
    docs: 'https://www.w3.org/WAI/tutorials/images/decision-tree/',
  },
  {
    id: 'broken-aria-reference',
    category: 'accessibility',
    title: 'ARIA attribute points at a missing id',
    why: 'aria-labelledby, aria-describedby and aria-controls must point at an element id that exists. If it does not, the control has no name or relationship for assistive technology.',
    fix: 'Add the matching id to the element, or correct the reference.',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-labelledby',
  },
  {
    id: 'icon-only-control',
    category: 'accessibility',
    title: 'Icon-only button or link with no name',
    why: 'A button or link that only contains an icon has no name, so a screen reader announces just "button" or "link".',
    fix: 'Add aria-label="{{ \'…\' | t }}" to the element, or a visually hidden text span inside it.',
    docs: 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html',
  },
  {
    id: 'positive-tabindex',
    category: 'accessibility',
    title: 'Positive tabindex',
    why: 'tabindex values above 0 force a custom tab order that jumps around the page and confuses keyboard users.',
    fix: 'Use tabindex="0" or "-1", and order the HTML so the natural tab order makes sense.',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/tabindex',
  },
  {
    id: 'html-missing-lang',
    category: 'accessibility',
    title: '<html> without a lang attribute',
    why: 'Screen readers use the lang attribute to pick the right pronunciation. Without it, they guess.',
    fix: 'Use <html lang="{{ request.locale.iso_code }}">.',
    docs: 'https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html',
  },
  {
    id: 'zoom-disabled',
    category: 'accessibility',
    title: 'Pinch-zoom disabled',
    why: 'user-scalable=no or maximum-scale=1 in the viewport tag stops shoppers with low vision from zooming in on mobile.',
    fix: 'Use <meta name="viewport" content="width=device-width, initial-scale=1">.',
    docs: 'https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html',
  },
];

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  if (!m) return new RegExp(`\\s${name}(\\s|>|/)`, 'i').test(tag) ? '' : undefined;
  return m[2] ?? m[3] ?? m[4] ?? '';
}

/** Every static id in the theme (HTML attributes and JS assignments). */
function collectIds(theme: Theme): Set<string> {
  const ids = new Set<string>();
  for (const f of theme.files.values()) {
    if (f.binary) continue;
    for (const m of f.text.matchAll(/\bid\s*=\s*["']([^"'{}\s]+)["']/g)) ids.add(m[1]);
    for (const m of f.text.matchAll(/\.id\s*=\s*['"`]([^'"`$]+)['"`]/g)) ids.add(m[1]);
    for (const m of f.text.matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([^'"]+)['"]/g)) ids.add(m[1]);
    // ids handed to snippets, e.g. {% render 'drawer', heading_id: 'filters-heading' %}
    for (const m of f.text.matchAll(/(?:\b|_)id\s*:\s*['"]([^'"{}\s]+)['"]/gi)) ids.add(m[1]);
  }
  return ids;
}


/** True when Liquid outside quoted attribute values could print extra attributes. */
function injectsAttributes(tag: string): boolean {
  const unquoted = tag.replace(/=\s*("[^"]*"|'[^']*')/g, '=""');
  return unquoted.includes('{{');
}

interface OpenTag {
  index: number;
  /** The whole opening tag, from "<" to ">". */
  tag: string;
  end: number;
}

/**
 * Opening tags of one element, tolerating ">" inside Liquid {{ }} and {% %}.
 * A single forward scan: no backtracking, so adversarial input stays linear.
 */
function openTags(src: string, lower: string, name: string): OpenTag[] {
  const out: OpenTag[] = [];
  const needle = '<' + name;
  let i = lower.indexOf(needle);
  while (i >= 0) {
    const next = lower[i + needle.length];
    if (next !== undefined && /[\w-]/.test(next)) {
      i = lower.indexOf(needle, i + 1);
      continue;
    }
    let j = i + needle.length;
    let end = -1;
    while (j < src.length) {
      const c = src[j];
      if (c === '>') {
        end = j;
        break;
      }
      if (c === '{' && (src[j + 1] === '{' || src[j + 1] === '%')) {
        const close = src.indexOf(src[j + 1] === '{' ? '}}' : '%}', j + 2);
        if (close < 0) break;
        j = close + 2;
        continue;
      }
      j++;
    }
    if (end < 0) break; // nothing after this point can close
    out.push({ index: i, tag: src.slice(i, end + 1), end: end + 1 });
    i = lower.indexOf(needle, end + 1);
  }
  return out;
}

/** Remove every run from `open` to `close` (case-insensitive), linear time. */
function removeBetween(s: string, open: string, close: string, keep = ''): string {
  const lower = s.toLowerCase();
  let out = '';
  let last = 0;
  let i = lower.indexOf(open);
  while (i >= 0) {
    const end = lower.indexOf(close, i + open.length);
    if (end < 0) break;
    out += s.slice(last, i) + keep;
    last = end + close.length;
    i = lower.indexOf(open, last);
  }
  return out + s.slice(last);
}

/** Remove Liquid output tags whose expression matches `test`. */
function removeOutputs(s: string, test: RegExp): string {
  let out = '';
  let last = 0;
  let i = s.indexOf('{{');
  while (i >= 0) {
    const end = s.indexOf('}}', i + 2);
    if (end < 0) break;
    if (test.test(s.slice(i + 2, end))) {
      out += s.slice(last, i);
      last = end + 2;
    }
    i = s.indexOf('{{', end + 2);
  }
  return out + s.slice(last);
}

/** Text a control would expose to a screen reader, roughly: markup and icons removed. */
function visibleText(inner: string): string {
  let t = removeBetween(inner, '<svg', '</svg>');
  t = removeOutputs(t, /inline_asset_content|\|\s*(asset_url|image_url)\b|svg/);
  let out = '';
  let last = 0;
  for (const tag of scanTags(t)) {
    out += t.slice(last, tag.start);
    last = tag.end;
  }
  t = out + t.slice(last);
  return t.replace(/<[^<>]*>/g, '').replace(/&nbsp;/g, '').trim();
}

/** A child that names the control: aria-label, an SVG <title>, a titled element or an image with alt text. */
const NAMED_CHILD = /aria-label(ledby)?\s*=|<title\b|\stitle\s*=\s*["'][^"']|\salt\s*=\s*["'][^"']/i;
const ICON_HINT = /<svg\b|\{%-?\s*render\s+['"]icon|inline_asset_content|icon[-_]/i;

function closeFinder(lower: string, el: string) {
  const close = `</${el}`;
  let cachedFrom = -1;
  let cachedAt = -1;
  return (from: number) => {
    if (cachedFrom >= 0 && from >= cachedFrom && (cachedAt < 0 || cachedAt >= from)) return cachedAt;
    cachedFrom = from;
    cachedAt = lower.indexOf(close, from);
    return cachedAt;
  };
}

export function run(theme: Theme): CheckResult {
  const findings: Finding[] = [];
  const ids = collectIds(theme);

  for (const file of liquidFiles(theme)) {
    const src = maskNonMarkup(file.text);
    const lower = src.toLowerCase();
    const at = (i: number) => ({ file: file.path, line: lineAt(file.text, i), excerpt: excerptAt(file.text, i) });

    for (const { tag, index } of openTags(src, lower, 'img')) {
      if (attr(tag, 'alt') !== undefined || injectsAttributes(tag)) continue;
      findings.push({
        check: 'img-missing-alt',
        category: 'accessibility',
        severity: 'warning',
        title: 'Image with no alt attribute',
        message: 'This <img> has no alt attribute.',
        ...at(index),
      });
    }

    for (const m of src.matchAll(/(?<![\w-])aria-(labelledby|describedby|controls)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const refs = (m[2] ?? m[3] ?? '').trim();
      if (!refs || /[{}%]/.test(refs)) continue; // built with Liquid, cannot resolve statically
      const missing = refs.split(/\s+/).filter((r) => r && !ids.has(r));
      if (!missing.length) continue;
      findings.push({
        check: 'broken-aria-reference',
        category: 'accessibility',
        severity: 'warning',
        title: `aria-${m[1].toLowerCase()} points at a missing id`,
        message: `No element in the theme has id "${missing.join('", "')}".`,
        ...at(m.index!),
      });
    }

    for (const el of ['button', 'a']) {
      const findClose = closeFinder(lower, el);
      const opens = openTags(src, lower, el);
      for (const [k, open] of opens.entries()) {
        if (/aria-label(ledby)?\s*=|\stitle\s*=/i.test(open.tag) || injectsAttributes(open.tag)) continue;
        const close = findClose(open.end);
        if (close < 0) break;
        // Buttons and links cannot nest: if another one opens first, this one is unclosed.
        if (k + 1 < opens.length && opens[k + 1].index < close) continue;
        const inner = src.slice(open.end, close);
        if (!ICON_HINT.test(inner) || NAMED_CHILD.test(inner) || visibleText(inner)) continue;
        findings.push({
          check: 'icon-only-control',
          category: 'accessibility',
          severity: 'warning',
          title: `Icon-only <${el}> with no accessible name`,
          message: `This <${el}> contains only an icon and has no aria-label.`,
          ...at(open.index),
        });
      }
    }

    for (const m of src.matchAll(/(?<![\w-])tabindex\s*=\s*["']?([1-9]\d*)/gi)) {
      findings.push({
        check: 'positive-tabindex',
        category: 'accessibility',
        severity: 'info',
        title: `tabindex="${m[1]}"`,
        message: 'A positive tabindex changes the natural keyboard order.',
        ...at(m.index!),
      });
    }

    if (file.path.startsWith('layout/')) {
      const html = openTags(src, lower, 'html')[0];
      if (html && attr(html.tag, 'lang') === undefined && !injectsAttributes(html.tag)) {
        findings.push({
          check: 'html-missing-lang',
          category: 'accessibility',
          severity: 'warning',
          title: '<html> has no lang attribute',
          message: 'The page language is not declared.',
          ...at(html.index),
        });
      }
      for (const meta of openTags(src, lower, 'meta')) {
        const content = attr(meta.tag, 'content') ?? '';
        if (attr(meta.tag, 'name') !== 'viewport') continue;
        if (!/user-scalable\s*=\s*(no|0)(?![\w.])|maximum-scale\s*=\s*1(\.0+)?(?![\d.])/i.test(content)) continue;
        findings.push({
          check: 'zoom-disabled',
          category: 'accessibility',
          severity: 'warning',
          title: 'Viewport blocks zooming',
          message: `The viewport tag sets "${content}".`,
          ...at(meta.index),
        });
      }
    }
  }

  return { findings };
}
