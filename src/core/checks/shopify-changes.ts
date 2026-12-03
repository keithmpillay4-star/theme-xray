import type { CheckInfo, Finding, Theme } from '../types';
import { excerptAt, lineAt, liquidFiles } from '../theme';
import { liquidTags, stripStrings } from '../liquid';
import type { CheckResult } from './index';

export const info: CheckInfo[] = [
  {
    id: 'legacy-customer-templates',
    category: 'shopify-changes',
    title: 'Legacy customer account pages',
    why: 'Shopify deprecated legacy customer accounts in February 2026 and will announce a final sunset date. Themes should no longer ship the old customers/* templates; a store on legacy accounts that switches to a theme without them is upgraded automatically.',
    fix: 'Move the store to new customer accounts (Settings → Customer accounts), then delete the templates/customers/* files and any links that point at them.',
    docs: 'https://shopify.dev/changelog/legacy-customer-accounts-are-deprecated',
  },
  {
    id: 'missing-account-component',
    category: 'shopify-changes',
    title: 'No <shopify-account> component',
    why: 'Since July 2026 the Theme Store requires the <shopify-account> component in the header, visible on desktop and mobile. It gives shoppers the new sign-in avatar and account menu.',
    fix: 'Add {% if shop.customer_accounts_enabled %}<shopify-account menu="customer-account-main-menu"></shopify-account>{% endif %} to your header section, and make sure it is visible on small screens too.',
    docs: 'https://shopify.dev/docs/storefronts/themes/customer-engagement/account-component',
  },
  {
    id: 'strict-liquid',
    category: 'shopify-changes',
    title: 'Liquid that fails strict parsing',
    why: 'Shopify is moving every theme to a stricter, faster Liquid parser. Code it cannot parse is rewritten automatically, and new Theme Store and App Store submissions must already be strict-parsable.',
    fix: 'Rewrite the expression in the supported form: use "and"/"or" instead of &&/||, move filters and conditions into an assign before the render tag, and drop parentheses from conditions.',
    docs: 'https://shopify.dev/docs/storefronts/themes/tools/strict-liquid-migration',
  },
];

interface StrictRule {
  test: (body: string, clean: string) => boolean;
  message: string;
}

const STRICT_RULES: StrictRule[] = [
  { test: (_b, c) => /&&|\|\|/.test(c), message: 'Uses && or ||. Liquid only understands "and" and "or".' },
  {
    test: (_b, c) => /^(if|elsif|unless)\b/.test(c) && /\(/.test(c),
    message: 'Uses parentheses in a condition. Liquid has no grouping; split it into separate conditions.',
  },
  {
    test: (_b, c) => /^(render|include)\b/.test(c) && /\|/.test(c),
    message: 'Applies a filter inside a render tag argument. Assign the filtered value to a variable first.',
  },
  {
    test: (_b, c) => /^(render|include)\b/.test(c) && /,\s*[\w.-]+\s*:\s*[^,]*\s(or|and)\s/.test(c),
    message: 'Passes a condition ("or"/"and") as a render argument. Assign it to a variable first.',
  },
  {
    test: (_b, c) => /^(render|include)\s+''\s+with\s+[\w-]+\s*:/.test(c),
    message: 'Uses "with" together with a key: value pair. Use a plain argument list instead.',
  },
  {
    test: (_b, c) => /^assign\s+[\w.-]+\s*=.*\s(or|and)\s/.test(c),
    message: 'Uses "or"/"and" inside an assign. Liquid does not evaluate logic in assign; use an if block.',
  },
  { test: (_b, c) => /^when\b.*\sand\s/.test(c), message: 'Uses "and" in a case/when. Only "or" and commas are allowed there.' },
  { test: (_b, c) => /^when\s*=>/.test(c), message: 'Uses "when =>", which is not valid Liquid.' },
];

export function run(theme: Theme): CheckResult {
  const findings: Finding[] = [];

  const legacy = [...theme.files.keys()].filter((p) => /^templates\/customers\/[^/]+\.(liquid|json)$/.test(p)).sort();
  for (const path of legacy) {
    findings.push({
      check: 'legacy-customer-templates',
      category: 'shopify-changes',
      severity: 'warning',
      title: 'Legacy customer account template',
      message: `${path} belongs to the deprecated legacy customer accounts.`,
      file: path,
    });
  }

  const hasAccount = [...theme.files.values()].some((f) => !f.binary && /<shopify-account[\s>]/i.test(f.text));
  const hasHeader = [...theme.files.keys()].some((p) => /^sections\/.*header.*\.liquid$/i.test(p));
  if (!hasAccount && (hasHeader || theme.files.has('layout/theme.liquid'))) {
    findings.push({
      check: 'missing-account-component',
      category: 'shopify-changes',
      severity: 'warning',
      title: 'Header has no <shopify-account> component',
      message: 'No file in the theme uses <shopify-account>, which the Theme Store now requires in the header.',
      file: [...theme.files.keys()].find((p) => /^sections\/header\.liquid$/i.test(p)),
    });
  }

  for (const file of liquidFiles(theme)) {
    for (const tag of liquidTags(file.text)) {
      const clean = stripStrings(tag.body);
      for (const rule of STRICT_RULES) {
        if (!rule.test(tag.body, clean)) continue;
        findings.push({
          check: 'strict-liquid',
          category: 'shopify-changes',
          severity: 'warning',
          title: 'Liquid the strict parser rejects',
          message: rule.message,
          file: file.path,
          line: lineAt(file.text, tag.index),
          excerpt: excerptAt(file.text, tag.index),
        });
        break;
      }
    }
  }

  return { findings };
}
