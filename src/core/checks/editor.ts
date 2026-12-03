import type { CheckInfo, Finding, Theme } from '../types';
import { filesIn, isObject, lineAt, liquidFiles, parseJsonLoose, readSchema } from '../theme';
import { liquidTags } from '../liquid';
import type { CheckResult } from './index';

export const info: CheckInfo[] = [
  {
    id: 'invalid-schema',
    category: 'editor',
    title: 'Broken {% schema %} JSON',
    why: 'If a section’s schema is not valid JSON, Shopify refuses the file and the section disappears from the theme editor.',
    fix: 'Fix the JSON syntax error in the {% schema %} block (often a trailing comma or a missing quote).',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/sections/section-schema',
  },
  {
    id: 'duplicate-setting-id',
    category: 'editor',
    title: 'Two settings with the same id',
    why: 'Setting ids must be unique within a section or block. Duplicates make one setting overwrite the other, and Shopify rejects the upload.',
    fix: 'Rename one of the settings and update the Liquid that reads it.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/settings',
  },
  {
    id: 'duplicate-block-type',
    category: 'editor',
    title: 'Two blocks with the same type',
    why: 'Block types must be unique within a section, otherwise the editor cannot tell them apart.',
    fix: 'Give each block definition a unique "type".',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/sections/section-schema#blocks',
  },
  {
    id: 'section-not-addable',
    category: 'editor',
    title: 'Section merchants cannot add',
    why: 'A section with no presets only appears where a template already places it. Merchants will never find it under "Add section", so it is either unused or locked in place.',
    fix: 'Add a "presets" entry to the schema so merchants can add it, or delete the section if it is no longer used.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/sections/section-schema#presets',
  },
  {
    id: 'missing-section-file',
    category: 'editor',
    title: 'Template uses a section that does not exist',
    why: 'A JSON template or section group that refers to a missing section file fails to render, and the theme editor shows an error for that page.',
    fix: 'Restore the missing section file, or remove the reference from the JSON file.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/templates/json-templates',
  },
  {
    id: 'missing-schema-name',
    category: 'editor',
    title: 'Section without a name',
    why: 'The schema "name" is what merchants see in the editor sidebar. Without it the section shows up unlabelled.',
    fix: 'Add a "name" to the {% schema %}, ideally as a "t:" translation key.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/sections/section-schema#name',
  },
  {
    id: 'setting-without-label',
    category: 'editor',
    title: 'Setting without a label',
    why: 'Settings with no label appear as an unlabelled field in the editor, so merchants guess what it does.',
    fix: 'Add a "label" to the setting.',
    docs: 'https://shopify.dev/docs/storefronts/themes/architecture/settings/input-settings',
  },
  {
    id: 'invalid-json-file',
    category: 'editor',
    title: 'Broken JSON file',
    why: 'Shopify cannot load a template, section group or settings file with a JSON syntax error.',
    fix: 'Fix the JSON syntax error.',
  },
];

type Json = Record<string, unknown>;
const NO_LABEL_TYPES = new Set(['header', 'paragraph', 'color_scheme_group', 'color_palette']);

function settingsChecks(settings: unknown, where: string, file: string, findings: Finding[]): void {
  if (!Array.isArray(settings)) return;
  const seen = new Set<string>();
  for (const s of settings as Json[]) {
    if (!isObject(s)) continue;
    const id = s.id as string | undefined;
    if (id) {
      if (seen.has(id)) {
        findings.push({
          check: 'duplicate-setting-id',
          category: 'editor',
          severity: 'critical',
          title: `Duplicate setting id "${id}"`,
          message: `The id "${id}" is used more than once in ${where}.`,
          file,
        });
      }
      seen.add(id);
    }
    if (!NO_LABEL_TYPES.has(String(s.type)) && s.id && !s.label) {
      findings.push({
        check: 'setting-without-label',
        category: 'editor',
        severity: 'info',
        title: `Setting "${s.id}" has no label`,
        message: `The ${String(s.type)} setting "${s.id}" in ${where} has no label.`,
        file,
      });
    }
  }
}

/**
 * Sections fetched by JavaScript through the Section Rendering API
 * (e.g. ?section_id=predictive-search) are mentioned by name somewhere else.
 */
function fetchedByName(theme: Theme, ownPath: string, name: string): boolean {
  const quoted = new RegExp(`['"\`=]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`&]`);
  for (const f of theme.files.values()) {
    if (f.binary || f.path === ownPath || f.path.startsWith('locales/')) continue;
    if (quoted.test(f.text)) return true;
  }
  return false;
}

export function run(theme: Theme): CheckResult {
  const findings: Finding[] = [];
  const sectionNames = new Set(filesIn(theme, 'sections', '.liquid').map((f) => f.path.slice(9, -7)));

  // Where sections are placed: JSON templates, section groups, and {% section %} tags.
  const placed = new Set<string>();
  for (const file of [...filesIn(theme, 'templates', '.json'), ...filesIn(theme, 'sections', '.json')]) {
    let json: Json;
    try {
      json = parseJsonLoose(file.text) as Json;
    } catch (e) {
      findings.push({
        check: 'invalid-json-file',
        category: 'editor',
        severity: 'critical',
        title: 'Broken JSON file',
        message: (e as Error).message,
        file: file.path,
      });
      continue;
    }
    const sections = (isObject(json) && isObject(json.sections) ? json.sections : {}) as Record<string, Json>;
    for (const [key, sec] of Object.entries(sections)) {
      const type = sec?.type;
      if (typeof type !== 'string') continue;
      placed.add(type);
      if (type !== 'apps' && !type.startsWith('_') && !sectionNames.has(type)) {
        const idx = file.text.indexOf(`"${type}"`);
        findings.push({
          check: 'missing-section-file',
          category: 'editor',
          severity: 'critical',
          title: `Missing section "${type}"`,
          message: `"${key}" uses type "${type}", but sections/${type}.liquid does not exist.`,
          file: file.path,
          line: idx >= 0 ? lineAt(file.text, idx) : undefined,
        });
      }
    }
  }
  for (const file of liquidFiles(theme)) {
    for (const tag of liquidTags(file.text)) {
      const m = /^section\s+['"]([^'"]+)['"]/.exec(tag.body);
      if (m) placed.add(m[1]);
    }
  }

  const settingsSchema = theme.files.get('config/settings_schema.json');
  if (settingsSchema) {
    try {
      const groups = parseJsonLoose(settingsSchema.text);
      if (!Array.isArray(groups)) throw new Error('settings_schema.json must be a JSON array of setting groups.');
      // Theme settings share one namespace across every group.
      const all = groups.flatMap((g) => (isObject(g) && Array.isArray(g.settings) ? g.settings : []));
      settingsChecks(all, 'theme settings', settingsSchema.path, findings);
    } catch (e) {
      findings.push({
        check: 'invalid-json-file',
        category: 'editor',
        severity: 'critical',
        title: 'Broken settings_schema.json',
        message: (e as Error).message,
        file: settingsSchema.path,
      });
    }
  }

  for (const file of [...filesIn(theme, 'sections', '.liquid'), ...filesIn(theme, 'blocks', '.liquid')]) {
    const schema = readSchema(file);
    const isSection = file.path.startsWith('sections/');
    if (!schema) continue;
    if (schema.error || !isObject(schema.json)) {
      findings.push({
        check: 'invalid-schema',
        category: 'editor',
        severity: 'critical',
        title: 'Broken {% schema %} JSON',
        message: schema.error ?? 'The schema is not a JSON object.',
        file: file.path,
        line: lineAt(file.text, schema.offset),
      });
      continue;
    }
    const json = schema.json as Json;
    const name = file.path.replace(/^(sections|blocks)\//, '').replace(/\.liquid$/, '');
    settingsChecks(json.settings, isSection ? 'this section' : 'this block', file.path, findings);

    if (isSection && !json.name) {
      findings.push({
        check: 'missing-schema-name',
        category: 'editor',
        severity: 'warning',
        title: 'Section has no name',
        message: `sections/${name}.liquid has a schema but no "name".`,
        file: file.path,
      });
    }

    if (Array.isArray(json.blocks)) {
      const types = new Set<string>();
      for (const b of json.blocks as unknown[]) {
        if (!isObject(b)) continue;
        const type = typeof b.type === 'string' ? b.type : undefined;
        if (!type) continue;
        if (types.has(type)) {
          findings.push({
            check: 'duplicate-block-type',
            category: 'editor',
            severity: 'warning',
            title: `Duplicate block type "${type}"`,
            message: `The block type "${type}" is defined more than once.`,
            file: file.path,
          });
        }
        types.add(type);
        settingsChecks(b.settings, `block "${type}"`, file.path, findings);
      }
    }

    const hasPresets = Array.isArray(json.presets) && json.presets.length > 0;
    if (isSection && !hasPresets && !placed.has(name) && !fetchedByName(theme, file.path, name)) {
      findings.push({
        check: 'section-not-addable',
        category: 'editor',
        severity: 'warning',
        title: `"${name}" can never appear in the editor`,
        message: `sections/${name}.liquid has no presets and no template or section group uses it, so merchants cannot add it anywhere.`,
        file: file.path,
      });
    }
  }

  return { findings };
}
