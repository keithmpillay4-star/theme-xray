import './ui/styles.css';
import { strToU8, zipSync } from 'fflate';
import { themeFromText, themeFromZip } from './core/theme';
import { analyze, SEVERITY_ORDER } from './core/checks';
import { toMarkdown } from './core/markdown';
import { CATEGORIES, type CategoryId, type Finding, type Report, type Severity } from './core/types';

const REPO = 'https://github.com/keithmpillay4-star/theme-xray';

const demoFiles = import.meta.glob('../demo-theme/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const app = document.getElementById('app')!;

interface State {
  report?: Report;
  category: CategoryId | 'all';
  severities: Set<Severity>;
  query: string;
}
const state: State = { category: 'all', severities: new Set(SEVERITY_ORDER), query: '' };

// ---------- helpers ----------

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const SEV_LABEL: Record<Severity, string> = { critical: 'Critical', warning: 'Warning', info: 'Note' };
const CHIP_LABEL: Record<Severity, string> = { critical: 'Critical', warning: 'Warnings', info: 'Notes' };

const ICONS = {
  logo: `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5eead4"/><stop offset="1" stop-color="#818cf8"/></linearGradient></defs><path d="M20 14h24l-4 8H24z" fill="url(#lg)"/><rect x="18" y="24" width="28" height="26" rx="5" fill="none" stroke="url(#lg)" stroke-width="3.5"/><path d="M24 37h4l3-6 4 12 3-6h3" fill="none" stroke="#5eead4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  github: `<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`,
  upload: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0l-5 5m5-5l5 5M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 018 0v3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`,
  download: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12m0 0l-5-5m5 5l5-5M4 20h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`,
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  ext: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6m0-6L10 14M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const CATEGORY_ICON: Record<CategoryId, string> = {
  'shopify-changes': `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6l2.1 2.1M5.6 18.4l2.1-2.1m8.6-8.6l2.1-2.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`,
  translations: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h9M8.5 3v2m3 0c-.8 4-3.5 7-7 9m2.5-6c1.2 2.2 3 3.8 5 4.6M13 21l4-9 4 9m-6.8-3h5.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  editor: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 4v16M5.5 8h1.5m-1.5 3h1.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  accessibility: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="4.5" r="1.8" fill="currentColor"/><path d="M5 8.5l7 1.5 7-1.5M12 10v4.5m0 0L9 21m3-6.5l3 6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  clutter: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function announce(msg: string) {
  const live = document.getElementById('live');
  if (live) live.textContent = msg;
}

function toast(msg: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.append(el);
  announce(msg);
  setTimeout(() => el.classList.add('toast--out'), 1800);
  setTimeout(() => el.remove(), 2200);
}

// ---------- layout ----------

function shell(inner: string) {
  return `
  <a class="skip" href="#main">Skip to content</a>
  <header class="topbar">
    <a class="brand" href="./" data-home>${ICONS.logo}<span>Theme X-ray</span></a>
    <nav class="topbar__nav" aria-label="Project">
      <a href="#how" class="topbar__link" data-scroll="how">What it checks</a>
      <a href="${REPO}" class="topbar__link topbar__gh" target="_blank" rel="noopener">${ICONS.github}<span>GitHub</span></a>
    </nav>
  </header>
  <main id="main" tabindex="-1">${inner}</main>
  <footer class="foot">
    <p>Free and open source (MIT). Built by <a href="https://www.linkedin.com/in/keith-pillayy" target="_blank" rel="noopener">Keith Pillay</a>.</p>
    <p class="foot__muted">Not affiliated with or endorsed by Shopify. Shopify is a trademark of Shopify Inc.</p>
  </footer>
  <div id="live" class="sr-only" aria-live="polite"></div>`;
}

// ---------- home ----------

function renderHome(error?: string) {
  app.innerHTML = shell(`
  <section class="hero">
    <div class="hero__glow" aria-hidden="true"></div>
    <p class="eyebrow"><span class="pulse" aria-hidden="true"></span> Free · open source · runs in your browser</p>
    <h1>See what’s wrong inside your <span class="grad">Shopify theme</span>.</h1>
    <p class="lede">Drop in a theme zip and get a plain-English health report in seconds: Shopify deprecations, missing translations, theme editor problems, accessibility gaps and dead code. With one-click fixes where it can.</p>

    <div class="drop" id="drop" role="button" tabindex="0" aria-label="Choose a theme zip file to scan" aria-describedby="drop-hint">
      <input type="file" id="file" accept=".zip,application/zip" class="sr-only" tabindex="-1" aria-hidden="true" />
      <div class="drop__icon">${ICONS.upload}</div>
      <p class="drop__title">Drop your theme <code>.zip</code> here</p>
      <p class="drop__hint" id="drop-hint">or <span class="link">choose a file</span> · works with Shopify admin downloads and GitHub zips</p>
      ${error ? `<p class="drop__error" role="alert">${esc(error)}</p>` : ''}
    </div>

    <div class="hero__actions">
      <button class="btn btn--ghost" id="demo">Try it with a demo theme</button>
      <span class="privacy">${ICONS.lock} Your theme never leaves your computer</span>
    </div>
  </section>

  <section class="how" id="how" aria-labelledby="how-title">
    <h2 id="how-title">What it checks</h2>
    <div class="how__grid">
      ${CATEGORIES.map(
        (c) => `<article class="how__card how__card--${c.id}">
          <div class="how__icon">${CATEGORY_ICON[c.id]}</div>
          <h3>${esc(c.label)}</h3>
          <p>${esc(c.blurb)}</p>
        </article>`,
      ).join('')}
      <article class="how__card how__card--cli">
        <div class="how__icon">&gt;_</div>
        <h3>In your terminal and CI</h3>
        <p>The same checks run from the command line, with Markdown and JSON output and a non-zero exit code for CI.</p>
      </article>
    </div>
  </section>

  <section class="steps" aria-labelledby="steps-title">
    <h2 id="steps-title">Get your theme file in a minute</h2>
    <ol class="steps__list">
      <li><span>1</span><p>In Shopify admin, go to <strong>Online Store → Themes</strong>.</p></li>
      <li><span>2</span><p>Next to your theme, click <strong>⋯ → Download theme file</strong>.</p></li>
      <li><span>3</span><p>Shopify emails you a link. Download the <strong>.zip</strong> and drop it above.</p></li>
    </ol>
  </section>`);

  const drop = document.getElementById('drop')!;
  const input = document.getElementById('file') as HTMLInputElement;
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => input.files?.[0] && loadFile(input.files[0]));
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('drop--over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('drop--over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('drop--over');
    const f = e.dataTransfer?.files?.[0];
    if (f) loadFile(f);
  });
  document.getElementById('demo')!.addEventListener('click', loadDemo);
  wireShell();
}

function wireShell() {
  app.querySelector('[data-home]')?.addEventListener('click', (e) => {
    e.preventDefault();
    state.report = undefined;
    history.replaceState(null, '', location.pathname);
    renderHome();
  });
  app.querySelectorAll<HTMLAnchorElement>('[data-scroll]').forEach((a) =>
    a.addEventListener('click', (e) => {
      const target = document.getElementById(a.dataset.scroll!);
      if (!target) {
        e.preventDefault();
        state.report = undefined;
        renderHome();
        document.getElementById(a.dataset.scroll!)?.scrollIntoView({ behavior: 'smooth' });
      }
    }),
  );
}

function renderLoading(name: string) {
  app.innerHTML = shell(`
  <section class="scanning" aria-busy="true">
    <div class="scanner" aria-hidden="true"><div class="scanner__beam"></div>${ICONS.logo}</div>
    <h1 class="scanning__title">Scanning <span class="grad">${esc(name)}</span>…</h1>
    <p class="lede">Reading Liquid, schemas and locale files locally in your browser.</p>
  </section>`);
  announce(`Scanning ${name}`);
}

// ---------- loading ----------

async function loadFile(file: File) {
  if (!/\.zip$/i.test(file.name)) return renderHome('That is not a .zip file. Download your theme from Shopify admin and drop the zip here.');
  const name = file.name.replace(/\.zip$/i, '');
  renderLoading(name);
  try {
    const [buf] = await Promise.all([file.arrayBuffer(), wait(500)]);
    const theme = themeFromZip(name, new Uint8Array(buf));
    if (!theme.files.size) return renderHome('No Shopify theme found in that zip. It should contain folders like layout, sections and snippets.');
    showReport(analyze(theme));
  } catch (e) {
    console.error(e);
    renderHome(`Could not read that zip: ${(e as Error).message}`);
  }
}

async function loadDemo() {
  renderLoading('Dusk (demo theme)');
  await wait(700);
  const texts: Record<string, string> = {};
  for (const [p, text] of Object.entries(demoFiles)) texts[p.replace('../demo-theme/', '')] = text;
  // A heavy, never-used image like many real themes carry (not stored in the repo).
  texts['assets/hero-banner-original.png'] = 'x'.repeat(720 * 1024);
  const theme = themeFromText('Dusk (demo theme)', texts);
  theme.files.get('assets/hero-banner-original.png')!.binary = true;
  history.replaceState(null, '', '#demo');
  showReport(analyze(theme));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function showReport(report: Report) {
  state.report = report;
  state.category = 'all';
  state.severities = new Set(SEVERITY_ORDER);
  state.query = '';
  renderReport();
  document.getElementById('main')?.focus();
  announce(`Scan complete. Score ${report.score} out of 100, ${report.findings.length} findings.`);
}

// ---------- report ----------

function scoreColor(score: number) {
  return score >= 90 ? 'var(--ok)' : score >= 65 ? 'var(--warn)' : 'var(--crit)';
}

function renderReport() {
  const r = state.report!;
  const count = (s: Severity) => r.findings.filter((f) => f.severity === s).length;
  const fixCount = Object.keys(r.fixes).length;
  const C = 2 * Math.PI * 52;
  const verdict =
    r.score >= 90 ? 'In great shape' : r.score >= 80 ? 'Healthy, a few things to tidy' : r.score >= 65 ? 'Needs some attention' : r.score >= 50 ? 'Needs work' : 'Needs urgent work';

  app.innerHTML = shell(`
  <section class="report">
    <div class="report__top">
      <button class="btn btn--text" id="again">${ICONS.back} Scan another theme</button>
    </div>

    <div class="summary">
      <div class="dial" style="--c:${scoreColor(r.score)}">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="52" class="dial__track"/>
          <circle cx="60" cy="60" r="52" class="dial__value" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-offset="${C * (1 - r.score / 100)}"/>
        </svg>
        <div class="dial__label"><strong data-count="${r.score}">0</strong><span>/ 100</span></div>
      </div>
      <div class="summary__text">
        <p class="eyebrow">Health report · grade ${esc(r.grade)}</p>
        <h1 class="summary__title">${esc(r.themeName)}</h1>
        <p class="summary__verdict" style="color:${scoreColor(r.score)}">${verdict}</p>
        <div class="pills">
          <span class="pill pill--critical"><b>${count('critical')}</b> critical</span>
          <span class="pill pill--warning"><b>${count('warning')}</b> warnings</span>
          <span class="pill pill--info"><b>${count('info')}</b> notes</span>
          <span class="pill"><b>${r.fileCount}</b> files · ${r.durationMs} ms</span>
        </div>
      </div>
      <div class="summary__actions">
        ${fixCount ? `<button class="btn btn--primary" id="fixes">${ICONS.download} Download ${fixCount} fix file${fixCount > 1 ? 's' : ''}</button>` : ''}
        <button class="btn btn--ghost" id="copy-md">${ICONS.copy} Copy report</button>
        <button class="btn btn--ghost" id="dl-md">${ICONS.download} Report (.md)</button>
      </div>
    </div>

    ${
      fixCount
        ? `<div class="fixnote">${ICONS.check}<p><strong>Missing translations, fixed for you.</strong> The fix files are your locale files with every missing key added (as a readable placeholder you can edit). Copy them into <code>locales/</code> and push.</p></div>`
        : ''
    }

    <div class="cats" role="tablist" aria-label="Categories">
      ${catTab('all', 'All', r.findings)}
      ${CATEGORIES.map((c) => catTab(c.id, c.label, r.findings.filter((f) => f.category === c.id))).join('')}
    </div>

    <div class="filters">
      <div class="filters__sev" role="group" aria-label="Severity">
        ${SEVERITY_ORDER.map(
          (s) => `<button class="chip chip--${s}" aria-pressed="${state.severities.has(s)}" data-sev="${s}">${CHIP_LABEL[s]}</button>`,
        ).join('')}
      </div>
      <label class="search"><span class="sr-only">Filter findings</span>
        <input type="search" id="q" placeholder="Filter by file or text…" value="${esc(state.query)}" />
      </label>
    </div>

    <div id="findings" role="tabpanel" aria-labelledby="tab-all" tabindex="0"></div>
  </section>`);

  wireShell();
  renderFindings();
  requestAnimationFrame(() => {
    const v = app.querySelector<SVGCircleElement>('.dial__value');
    if (v) v.style.strokeDashoffset = v.dataset.offset!;
    const n = app.querySelector<HTMLElement>('[data-count]');
    if (n) countUp(n, Number(n.dataset.count));
  });

  document.getElementById('again')!.addEventListener('click', () => {
    state.report = undefined;
    history.replaceState(null, '', location.pathname);
    renderHome();
    document.getElementById('drop')?.focus();
  });
  document.getElementById('fixes')?.addEventListener('click', () => {
    const files: Record<string, Uint8Array> = {};
    for (const [p, c] of Object.entries(r.fixes)) files[p] = strToU8(c);
    download('theme-xray-fixes.zip', zipSync(files) as BlobPart, 'application/zip');
    toast('Fix files downloaded');
  });
  document.getElementById('copy-md')!.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(toMarkdown(r));
      toast('Report copied as Markdown');
    } catch {
      download(`theme-xray-${slug(r.themeName)}.md`, toMarkdown(r), 'text/markdown');
    }
  });
  document.getElementById('dl-md')!.addEventListener('click', () => download(`theme-xray-${slug(r.themeName)}.md`, toMarkdown(r), 'text/markdown'));
  const tabs = [...app.querySelectorAll<HTMLButtonElement>('[data-cat]')];
  const selectTab = (b: HTMLButtonElement, focus = false) => {
    state.category = b.dataset.cat as State['category'];
    for (const x of tabs) {
      x.setAttribute('aria-selected', String(x === b));
      x.tabIndex = x === b ? 0 : -1;
    }
    document.getElementById('findings')!.setAttribute('aria-labelledby', b.id);
    if (focus) b.focus();
    renderFindings();
  };
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => selectTab(b));
    b.addEventListener('keydown', (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectTab(tabs[(next + tabs.length) % tabs.length], true);
    });
  });
  app.querySelectorAll<HTMLButtonElement>('[data-sev]').forEach((b) =>
    b.addEventListener('click', () => {
      const s = b.dataset.sev as Severity;
      if (state.severities.has(s)) state.severities.delete(s);
      else state.severities.add(s);
      b.setAttribute('aria-pressed', String(state.severities.has(s)));
      renderFindings();
    }),
  );
  document.getElementById('q')!.addEventListener('input', (e) => {
    state.query = (e.target as HTMLInputElement).value;
    renderFindings();
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';

function countUp(el: HTMLElement, to: number) {
  const start = performance.now();
  const step = (t: number) => {
    const p = Math.min(1, (t - start) / 900);
    el.textContent = String(Math.round(to * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function catTab(id: string, label: string, list: Finding[]) {
  const worst = SEVERITY_ORDER.find((s) => list.some((f) => f.severity === s));
  const selected = state.category === id;
  return `<button role="tab" class="cat" id="tab-${id}" data-cat="${id}" aria-controls="findings" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">
    ${id === 'all' ? '' : `<span class="cat__icon">${CATEGORY_ICON[id as CategoryId]}</span>`}
    <span>${esc(label)}</span>
    <span class="cat__count ${worst ? `cat__count--${worst}` : 'cat__count--ok'}">${list.length || ICONS.check}</span>
  </button>`;
}

function renderFindings() {
  const r = state.report!;
  const q = state.query.trim().toLowerCase();
  const list = r.findings.filter(
    (f) =>
      (state.category === 'all' || f.category === state.category) &&
      state.severities.has(f.severity) &&
      (!q || `${f.title} ${f.message} ${f.file ?? ''} ${f.excerpt ?? ''}`.toLowerCase().includes(q)),
  );
  const host = document.getElementById('findings')!;
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => announce(`${list.length} finding${list.length === 1 ? '' : 's'} shown`), 600);
  if (!list.length) {
    host.innerHTML = `<div class="empty">${ICONS.check}<p>${r.findings.length ? 'Nothing matches these filters.' : 'No problems found. This theme is in great shape.'}</p></div>`;
    return;
  }
  const groups = new Map<string, Finding[]>();
  for (const f of list) groups.set(f.check, [...(groups.get(f.check) ?? []), f]);
  const ordered = [...groups.entries()].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(worstOf(a[1])) - SEVERITY_ORDER.indexOf(worstOf(b[1])) ||
      CATEGORIES.findIndex((c) => c.id === a[1][0].category) - CATEGORIES.findIndex((c) => c.id === b[1][0].category),
  );
  host.innerHTML = ordered
    .map(([id, items], i) => {
      const c = r.checks[id];
      const sev = worstOf(items);
      const cat = CATEGORIES.find((x) => x.id === c.category)!;
      return `<details class="group group--${sev}" ${i < 3 ? 'open' : ''}>
        <summary>
          <span class="sev sev--${sev}">${SEV_LABEL[sev]}</span>
          <span class="group__title">${esc(c.title)}</span>
          <span class="group__cat">${esc(cat.label)}</span>
          <span class="group__count">${items.length}</span>
        </summary>
        <div class="group__body">
          <div class="explain">
            <div><h4>Why it matters</h4><p>${esc(c.why)}</p></div>
            <div><h4>How to fix</h4><p>${esc(c.fix)}</p>${c.docs ? `<a class="docs" href="${esc(c.docs)}" target="_blank" rel="noopener">Read the docs ${ICONS.ext}</a>` : ''}</div>
          </div>
          <ul class="items">
            ${items
              .slice(0, 200)
              .map(
                (f) => `<li class="item">
                  <div class="item__head">
                    <span class="dot dot--${f.severity}" title="${SEV_LABEL[f.severity]}"></span>
                    <span class="item__title">${esc(f.title)}</span>
                    ${f.file ? `<code class="item__file">${esc(f.file)}${f.line ? `<span>:${f.line}</span>` : ''}</code>` : ''}
                  </div>
                  <p class="item__msg">${esc(f.message)}</p>
                  ${f.excerpt ? `<pre class="item__code"><code>${f.line ? `<span class="ln">${f.line}</span>` : ''}${esc(f.excerpt)}</code></pre>` : ''}
                </li>`,
              )
              .join('')}
            ${items.length > 200 ? `<li class="item item--more">…and ${items.length - 200} more. Download the report for the full list.</li>` : ''}
          </ul>
        </div>
      </details>`;
    })
    .join('');
}

let announceTimer: ReturnType<typeof setTimeout> | undefined;

const worstOf = (items: Finding[]) => SEVERITY_ORDER.find((s) => items.some((f) => f.severity === s))!;

// ---------- boot ----------

if (location.hash === '#demo') loadDemo();
else renderHome();
window.addEventListener('hashchange', () => {
  if (location.hash === '#demo' && !state.report) loadDemo();
});
