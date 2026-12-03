import type { CheckInfo, Finding, Report, Severity, Theme } from '../types';
import * as shopifyChanges from './shopify-changes';
import * as translations from './translations';
import * as editor from './editor';
import * as accessibility from './accessibility';
import * as clutter from './clutter';

export interface CheckResult {
  findings: Finding[];
  fixes?: Record<string, string>;
}

const MODULES = [shopifyChanges, translations, editor, accessibility, clutter];

export const CHECKS: Record<string, CheckInfo> = Object.fromEntries(
  MODULES.flatMap((m) => m.info).map((c) => [c.id, c]),
);

const WEIGHT: Record<Severity, number> = { critical: 6, warning: 2, info: 0.5 };
/**
 * One noisy check can only cost so much, so a theme with 200 unused snippets is not graded F.
 * Notes (info) are housekeeping and cost at most a few points per check.
 */
const CAP_PER_CHECK = 12;
const INFO_CAP_PER_CHECK = 3;

export const SEVERITY_ORDER: Severity[] = ['critical', 'warning', 'info'];

export function score(findings: Finding[]): number {
  const serious = new Map<string, number>();
  const notes = new Map<string, number>();
  for (const f of findings) {
    const bucket = f.severity === 'info' ? notes : serious;
    bucket.set(f.check, (bucket.get(f.check) ?? 0) + WEIGHT[f.severity]);
  }
  let penalty = 0;
  for (const p of serious.values()) penalty += Math.min(p, CAP_PER_CHECK);
  for (const p of notes.values()) penalty += Math.min(p, INFO_CAP_PER_CHECK);
  return Math.max(0, Math.round(100 - penalty));
}

export function grade(s: number): string {
  if (s >= 90) return 'A';
  if (s >= 80) return 'B';
  if (s >= 65) return 'C';
  if (s >= 50) return 'D';
  return 'F';
}

export function analyze(theme: Theme): Report {
  const started = performance.now();
  const findings: Finding[] = [];
  const fixes: Record<string, string> = {};
  for (const mod of MODULES) {
    const r = mod.run(theme);
    findings.push(...r.findings);
    Object.assign(fixes, r.fixes ?? {});
  }
  findings.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      (a.file ?? '').localeCompare(b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0),
  );
  const s = score(findings);
  return {
    themeName: theme.name,
    fileCount: theme.files.size,
    score: s,
    grade: grade(s),
    findings,
    checks: CHECKS,
    fixes,
    durationMs: Math.round(performance.now() - started),
  };
}
