import type { CheckInfo, Finding, Theme } from '../types';
import { filesIn, liquidFiles } from '../theme';
import { renderedSnippets } from '../liquid';
import type { CheckResult } from './index';

export const info: CheckInfo[] = [
  {
    id: 'unused-snippet',
    category: 'clutter',
    title: 'Snippet that nothing renders',
    why: 'Snippets that are never rendered are dead code. They make the theme harder to understand and are often left over from removed features or apps.',
    fix: 'Search the theme for the snippet name; if nothing uses it, delete it. Check app embeds first if it looks app-related.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/snippets',
  },
  {
    id: 'unused-asset',
    category: 'clutter',
    title: 'Asset that nothing references',
    why: 'Assets no file mentions are usually left over from old designs or uninstalled apps.',
    fix: 'Confirm it is not referenced from the admin (for example in rich text), then delete it.',
  },
  {
    id: 'large-asset',
    category: 'clutter',
    title: 'Heavy asset file',
    why: 'Large images, fonts and scripts slow down every page that loads them, especially on mobile data.',
    fix: 'Compress images (or upload them to Files and use image_url with a width), minify scripts and styles, and load heavy scripts only where needed.',
    docs: 'https://shopify.dev/docs/storefronts/themes/best-practices/performance',
  },
];

const KB = 1024;

function formatSize(bytes: number): string {
  return bytes >= KB * KB ? `${(bytes / KB / KB).toFixed(1)} MB` : `${Math.round(bytes / KB)} KB`;
}

export function run(theme: Theme): CheckResult {
  const findings: Finding[] = [];

  const used = new Set<string>();
  let dynamic = false;
  for (const file of liquidFiles(theme)) {
    const r = renderedSnippets(file.text);
    r.names.forEach((n) => used.add(n));
    dynamic ||= r.dynamic;
  }
  for (const file of filesIn(theme, 'snippets', '.liquid')) {
    const name = file.path.slice('snippets/'.length, -'.liquid'.length);
    if (used.has(name)) continue;
    findings.push({
      check: 'unused-snippet',
      category: 'clutter',
      severity: 'info',
      title: `Unused snippet "${name}"`,
      message: dynamic
        ? `No file renders "${name}" by name. The theme also renders some snippets by variable, so double-check before deleting.`
        : `No file in the theme renders "${name}".`,
      file: file.path,
    });
  }

  const corpus = [...theme.files.values()].filter((f) => !f.binary);
  // Asset names built in Liquid, e.g. icon | prepend: 'icon-' | append: '.svg'
  const prefixes = new Set<string>();
  for (const f of liquidFiles(theme)) {
    for (const m of f.text.matchAll(/prepend:\s*['"]([\w.-]{3,})['"]|['"]([\w.-]{3,})['"]\s*\|\s*append\b/g)) {
      prefixes.add(m[1] ?? m[2]);
    }
  }
  for (const file of filesIn(theme, 'assets')) {
    const base = file.path.slice('assets/'.length);
    const stem = base.replace(/\.liquid$/, '');
    const referenced =
      [...prefixes].some((p) => base.startsWith(p)) ||
      corpus.some((f) => f.path !== file.path && (f.text.includes(base) || f.text.includes(stem)));
    if (!referenced) {
      findings.push({
        check: 'unused-asset',
        category: 'clutter',
        severity: 'info',
        title: `Unused asset "${base}"`,
        message: `No file in the theme mentions "${stem}".`,
        file: file.path,
      });
    }
    const isCode = /\.(js|css|scss)(\.liquid)?$/.test(base);
    const limit = isCode ? 150 * KB : 500 * KB;
    if (file.size > limit) {
      findings.push({
        check: 'large-asset',
        category: 'clutter',
        severity: file.size > limit * 3 ? 'warning' : 'info',
        title: `${base} is ${formatSize(file.size)}`,
        message: isCode
          ? `This ${base.split('.').pop()} file is over ${formatSize(limit)}, which is heavy for a theme script or stylesheet.`
          : `This file is over ${formatSize(limit)}. Shoppers download it in full wherever it is used.`,
        file: file.path,
      });
    }
  }

  return { findings };
}
