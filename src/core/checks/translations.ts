import type { CheckInfo, Finding, Theme, ThemeFile } from '../types';
import { excerptAt, filesIn, isObject, lineAt, liquidFiles, maskComments, parseJsonLoose, readSchema } from '../theme';
import type { CheckResult } from './index';

export const info: CheckInfo[] = [
  {
    id: 'missing-storefront-translation',
    category: 'translations',
    title: 'Storefront text with no translation',
    why: 'When a {{ "key" | t }} has no entry in the default locale file, shoppers see "Translation missing: en.key" on the live store.',
    fix: 'Add the key to the default locale file. Theme X-ray generates an updated file with every missing key filled in, ready to edit.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/locales/storefront-locale-files',
  },
  {
    id: 'missing-schema-translation',
    category: 'translations',
    title: 'Editor label with no translation',
    why: 'Schema labels written as "t:..." need an entry in the default .schema.json locale file, or the theme editor shows the raw key to the merchant and Shopify may reject the upload.',
    fix: 'Add the key to locales/<default>.schema.json. Theme X-ray generates an updated file with every missing key filled in.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/locales/schema-locale-files',
  },
  {
    id: 'missing-default-locale',
    category: 'translations',
    title: 'No default locale file',
    why: 'Every theme needs exactly one locales/*.default.json file. Without it, all translated text on the storefront is missing.',
    fix: 'Rename the main language file to end in .default.json, for example locales/en.default.json.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/locales',
  },
  {
    id: 'incomplete-locale',
    category: 'translations',
    title: 'Language file behind the default',
    why: 'Keys that exist in the default language but not in another language fall back to the default, so shoppers on that language see a mix of languages.',
    fix: 'Translate the missing keys, or use Shopify’s Translate & Adapt app to fill them in.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/locales',
  },
  {
    id: 'invalid-locale-json',
    category: 'translations',
    title: 'Locale file is not valid JSON',
    why: 'Shopify cannot read a locale file with a JSON syntax error, so every key in it is missing.',
    fix: 'Fix the JSON syntax error (often a trailing comma or a missing quote).',
  },
];

type Json = Record<string, unknown>;

/** Keys that would reach Object.prototype if used as property names. */
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);
export const isSafeKey = (key: string) => !key.split('.').some((p) => UNSAFE.has(p) || p === '');

function lookup(obj: unknown, key: string): unknown {
  let cur: unknown = obj;
  for (const part of key.split('.')) {
    if (isObject(cur) && Object.hasOwn(cur, part)) cur = cur[part];
    else return undefined;
  }
  return cur;
}

function setDeep(obj: Json, key: string, value: string): void {
  if (!isSafeKey(key)) return;
  const parts = key.split('.');
  let cur = obj;
  for (const part of parts.slice(0, -1)) {
    if (!Object.hasOwn(cur, part) || !isObject(cur[part])) cur[part] = {};
    cur = cur[part] as Json;
  }
  cur[parts[parts.length - 1]] = value;
}

/** Every leaf key path ("a.b.c"), iteratively so deeply nested files cannot overflow the stack. */
function leafKeys(root: unknown): string[] {
  const out: string[] = [];
  const stack: [unknown, string][] = [[root, '']];
  while (stack.length) {
    const [v, prefix] = stack.pop()!;
    if (isObject(v)) for (const [k, child] of Object.entries(v)) stack.push([child, prefix ? `${prefix}.${k}` : k]);
    else if (prefix) out.push(prefix);
  }
  return out;
}

/** "products.product.add_to_cart" -> "Add to cart" */
export function humanize(key: string): string {
  const last = key.split('.').pop() ?? key;
  const words = last.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function readLocale(file: ThemeFile, findings: Finding[]): Json | undefined {
  try {
    const data = parseJsonLoose(file.text);
    if (!isObject(data)) throw new Error('The file must contain a JSON object ({ ... }).');
    return data;
  } catch (e) {
    const parsed = e instanceof SyntaxError;
    findings.push({
      check: 'invalid-locale-json',
      category: 'translations',
      severity: 'critical',
      title: parsed ? 'Locale file is not valid JSON' : 'Locale file is not a JSON object',
      message: (e as Error).message,
      file: file.path,
    });
    return undefined;
  }
}

interface KeyUse {
  key: string;
  file: string;
  line?: number;
  excerpt?: string;
}

function collectSchemaKeys(value: unknown, file: string, out: KeyUse[]): void {
  if (typeof value === 'string') {
    if (value.startsWith('t:')) out.push({ key: value.slice(2), file });
  } else if (Array.isArray(value)) {
    for (const v of value) collectSchemaKeys(v, file, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectSchemaKeys(v, file, out);
  }
}

export function run(theme: Theme): CheckResult {
  const findings: Finding[] = [];
  const fixes: Record<string, string> = {};
  const locales = filesIn(theme, 'locales', '.json');
  const storefrontDefault = locales.find((f) => /\.default\.json$/.test(f.path));
  const schemaDefault = locales.find((f) => /\.default\.schema\.json$/.test(f.path));

  // Storefront keys: {{ 'key' | t }}
  const storefrontUses: KeyUse[] = [];
  for (const file of liquidFiles(theme)) {
    const src = maskComments(file.text);
    const re = /(['"])([A-Za-z0-9_\-]+(?:\.[A-Za-z0-9_\-]+)+)\1\s*\|\s*(?:t|translate)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      storefrontUses.push({ key: m[2], file: file.path, line: lineAt(file.text, m.index), excerpt: excerptAt(file.text, m.index) });
    }
  }

  if (!storefrontDefault) {
    if (storefrontUses.length || locales.length) {
      findings.push({
        check: 'missing-default-locale',
        category: 'translations',
        severity: 'critical',
        title: 'No default locale file',
        message: 'No locales/*.default.json file was found, so storefront translations cannot resolve.',
      });
    }
  } else {
    const data = readLocale(storefrontDefault, findings);
    if (data) {
      const missing = new Map<string, KeyUse>();
      for (const use of storefrontUses) {
        if (isSafeKey(use.key) && lookup(data, use.key) === undefined && !missing.has(use.key)) missing.set(use.key, use);
      }
      for (const use of missing.values()) {
        findings.push({
          check: 'missing-storefront-translation',
          category: 'translations',
          severity: 'critical',
          title: `Missing translation: ${use.key}`,
          message: `Shoppers will see "Translation missing: ${use.key}". The key is not in ${storefrontDefault.path}.`,
          file: use.file,
          line: use.line,
          excerpt: use.excerpt,
        });
      }
      if (missing.size) {
        const fixed = structuredClone(data);
        for (const key of missing.keys()) setDeep(fixed, key, humanize(key));
        fixes[storefrontDefault.path] = JSON.stringify(fixed, null, 2) + '\n';
      }
      checkOtherLocales(locales, storefrontDefault, data, /\.json$/, /\.schema\.json$/, findings);
    }
  }

  // Schema keys: "t:sections.header.name"
  const schemaUses: KeyUse[] = [];
  for (const file of [...filesIn(theme, 'sections', '.liquid'), ...filesIn(theme, 'blocks', '.liquid')]) {
    const schema = readSchema(file);
    if (schema?.json) collectSchemaKeys(schema.json, file.path, schemaUses);
  }
  const settingsSchema = theme.files.get('config/settings_schema.json');
  if (settingsSchema) {
    try {
      collectSchemaKeys(parseJsonLoose(settingsSchema.text), settingsSchema.path, schemaUses);
    } catch {
      /* reported by the editor check */
    }
  }
  for (const file of [...filesIn(theme, 'sections', '.json'), ...filesIn(theme, 'templates', '.json')]) {
    try {
      const json = parseJsonLoose(file.text);
      if (isObject(json) && typeof json.name === 'string' && json.name.startsWith('t:')) schemaUses.push({ key: json.name.slice(2), file: file.path });
    } catch {
      /* reported by the editor check */
    }
  }

  if (schemaUses.length) {
    const data = schemaDefault ? readLocale(schemaDefault, findings) : {};
    if (data) {
      const missing = new Map<string, KeyUse[]>();
      for (const use of schemaUses) {
        if (!isSafeKey(use.key) || lookup(data, use.key) !== undefined) continue;
        missing.set(use.key, [...(missing.get(use.key) ?? []), use]);
      }
      for (const [key, uses] of missing) {
        const files = [...new Set(uses.map((u) => u.file))];
        findings.push({
          check: 'missing-schema-translation',
          category: 'translations',
          severity: 'warning',
          title: `Missing editor label: ${key}`,
          message: `The theme editor will show "t:${key}" instead of a label${files.length > 1 ? ` (used in ${files.length} files)` : ''}.`,
          file: files[0],
        });
      }
      if (missing.size) {
        const fixed = structuredClone(data);
        for (const key of missing.keys()) setDeep(fixed, key, humanize(key));
        const path = schemaDefault?.path ?? (storefrontDefault ? storefrontDefault.path.replace(/\.json$/, '.schema.json') : 'locales/en.default.schema.json');
        fixes[path] = JSON.stringify(fixed, null, 2) + '\n';
      }
      if (schemaDefault) checkOtherLocales(locales, schemaDefault, data, /\.schema\.json$/, null, findings);
    }
  }

  return { findings, fixes };
}

function checkOtherLocales(
  locales: ThemeFile[],
  defaultFile: ThemeFile,
  defaultData: Json,
  include: RegExp,
  exclude: RegExp | null,
  findings: Finding[],
): void {
  const keys = leafKeys(defaultData);
  const behind: { file: ThemeFile; missing: number }[] = [];
  for (const file of locales) {
    if (file === defaultFile || !include.test(file.path) || (exclude && exclude.test(file.path))) continue;
    if (/\.default\./.test(file.path)) continue;
    const data = readLocale(file, findings);
    if (!data) continue;
    const missing = keys.filter((k) => lookup(data, k) === undefined).length;
    if (missing) behind.push({ file, missing });
  }
  if (!behind.length) return;
  // One finding per kind of locale file: themes often ship dozens of languages.
  behind.sort((a, b) => b.missing - a.missing);
  const kind = /schema/.test(defaultFile.path) ? 'editor' : 'storefront';
  const list = behind.map((b) => `${b.file.path.replace('locales/', '').replace(/\.(schema\.)?json$/, '')} (${b.missing})`);
  findings.push({
    check: 'incomplete-locale',
    category: 'translations',
    severity: 'info',
    title: `${behind.length} ${kind} language file${behind.length > 1 ? 's are' : ' is'} incomplete`,
    message: `Keys from ${defaultFile.path} missing per language (of ${keys.length}): ${list.slice(0, 12).join(', ')}${list.length > 12 ? `, and ${list.length - 12} more` : ''}.`,
    file: behind[0].file.path,
  });
}
