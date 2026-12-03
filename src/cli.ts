import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isUnsafePath, themeFromEntries, themeFromZip } from './core/theme';
import { analyze } from './core/checks';
import { toMarkdown } from './core/markdown';
import { CATEGORIES, type Severity } from './core/types';

const HELP = `Theme X-ray: a health check for Shopify themes

Usage:
  theme-xray <theme-folder-or-zip> [options]

Options:
  --json             Print the full report as JSON
  --markdown         Print the report as Markdown
  --fix-dir <dir>    Write generated fix files (missing translations) into <dir>
  --fail-on <level>  Exit with code 1 if any finding is at least this severe:
                     critical | warning | info (default: critical)
  -h, --help         Show this help
`;

function readDir(root: string): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[relative(root, full).split(sep).join('/')] = readFileSync(full);
    }
  };
  walk(root);
  return out;
}

const color = (code: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = color(31);
const yellow = color(33);
const dim = color(2);
const bold = color(1);
const SEV_LABEL: Record<Severity, string> = { critical: red('critical'), warning: yellow('warning '), info: dim('info    ') };

export function main(argv: string[]): number {
  const args = [...argv];
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    process.stdout.write(HELP);
    return args.length ? 0 : 2;
  }
  const take = (flag: string) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const fixDir = take('--fix-dir');
  const failOn = (take('--fail-on') ?? 'critical') as Severity;
  const asJson = args.includes('--json');
  const asMd = args.includes('--markdown');
  const target = args.find((a) => !a.startsWith('--'));
  if (!target) {
    process.stderr.write('Give a theme folder or .zip file.\n');
    return 2;
  }
  const path = resolve(target);
  let theme;
  try {
    theme = statSync(path).isDirectory()
      ? themeFromEntries(basename(path), readDir(path))
      : themeFromZip(basename(path).replace(/\.zip$/i, ''), readFileSync(path));
  } catch (e) {
    process.stderr.write(`Could not read ${target}: ${(e as Error).message}\n`);
    return 2;
  }
  if (!theme.files.size) {
    process.stderr.write(`${target} does not look like a Shopify theme (no layout, sections, snippets… folders).\n`);
    return 2;
  }

  const report = analyze(theme);

  if (asJson) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  else if (asMd) process.stdout.write(toMarkdown(report));
  else {
    const n = (s: Severity) => report.findings.filter((f) => f.severity === s).length;
    process.stdout.write(`\n${bold(`Theme X-ray · ${report.themeName}`)}  ${dim(`${report.fileCount} files · ${report.durationMs} ms`)}\n`);
    process.stdout.write(`Score ${bold(`${report.score}/100`)} (grade ${report.grade}) · ${red(`${n('critical')} critical`)} · ${yellow(`${n('warning')} warnings`)} · ${n('info')} notes\n`);
    for (const cat of CATEGORIES) {
      const list = report.findings.filter((f) => f.category === cat.id);
      if (!list.length) continue;
      process.stdout.write(`\n${bold(cat.label)} ${dim(`(${list.length})`)}\n`);
      for (const f of list) {
        const where = f.file ? dim(` ${f.file}${f.line ? `:${f.line}` : ''}`) : '';
        process.stdout.write(`  ${SEV_LABEL[f.severity]} ${f.title}${where}\n`);
      }
    }
    const fixCount = Object.keys(report.fixes).length;
    if (fixCount && !fixDir) process.stdout.write(`\n${fixCount} fix file(s) available. Re-run with --fix-dir <dir> to write them.\n`);
    process.stdout.write('\n');
  }

  if (fixDir) {
    const base = resolve(fixDir);
    for (const [p, content] of Object.entries(report.fixes)) {
      const out = resolve(base, p);
      if (isUnsafePath(p) || !out.startsWith(base + sep)) {
        process.stderr.write(`Skipped unsafe fix path ${p}
`);
        continue;
      }
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, content);
      if (!asJson && !asMd) process.stdout.write(`Wrote ${out}\n`);
    }
  }

  const order: Severity[] = ['critical', 'warning', 'info'];
  const threshold = order.indexOf(failOn);
  if (threshold < 0) {
    process.stderr.write(`--fail-on must be critical, warning or info.\n`);
    return 2;
  }
  return report.findings.some((f) => order.indexOf(f.severity) <= threshold) ? 1 : 0;
}
