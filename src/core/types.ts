export type Severity = 'critical' | 'warning' | 'info';

export type CategoryId = 'shopify-changes' | 'translations' | 'editor' | 'accessibility' | 'clutter';

export interface Category {
  id: CategoryId;
  label: string;
  blurb: string;
}

export const CATEGORIES: Category[] = [
  {
    id: 'shopify-changes',
    label: 'Shopify changes',
    blurb: 'Things Shopify has deprecated or now requires, that this theme has not caught up with.',
  },
  {
    id: 'translations',
    label: 'Translations',
    blurb: 'Text that will show up as "Translation missing" or a raw t: key to shoppers or in the editor.',
  },
  {
    id: 'editor',
    label: 'Theme editor',
    blurb: 'Problems merchants hit when they customise the theme in the Shopify editor.',
  },
  {
    id: 'accessibility',
    label: 'Accessibility',
    blurb: 'Markup that screen readers and keyboard users will struggle with.',
  },
  {
    id: 'clutter',
    label: 'Clutter',
    blurb: 'Dead code and heavy files that make the theme harder to maintain or slower to load.',
  },
];

export interface Finding {
  /** Stable id of the check that produced this, e.g. "legacy-customer-templates". */
  check: string;
  category: CategoryId;
  severity: Severity;
  /** Short headline, plain English. */
  title: string;
  /** What exactly is wrong, specific to this file. */
  message: string;
  file?: string;
  line?: number;
  /** Short code excerpt from the offending line. */
  excerpt?: string;
}

/** Explanations shared by every finding of one check. */
export interface CheckInfo {
  id: string;
  category: CategoryId;
  title: string;
  why: string;
  fix: string;
  docs?: string;
}

export interface ThemeFile {
  path: string;
  text: string;
  /** Size in bytes of the original file (binary files have text ''). */
  size: number;
  binary: boolean;
}

export interface Theme {
  name: string;
  files: Map<string, ThemeFile>;
}

export interface Report {
  themeName: string;
  fileCount: number;
  score: number;
  grade: string;
  findings: Finding[];
  checks: Record<string, CheckInfo>;
  /** Generated files that fix problems, keyed by theme path. */
  fixes: Record<string, string>;
  durationMs: number;
}
