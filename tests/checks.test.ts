import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { themeFromText, themeFromZip, findThemeRoot, stripJsonComments, LIMITS } from '../src/core/theme';
import { analyze, score, grade } from '../src/core/checks';
import { toMarkdown } from '../src/core/markdown';
import type { Finding } from '../src/core/types';

const SCHEMA = (json: object) => `{% schema %}${JSON.stringify(json)}{% endschema %}`;

function run(files: Record<string, string>) {
  return analyze(themeFromText('test', { 'layout/theme.liquid': '<html lang="en"><body>{{ content_for_layout }}</body></html>', ...files }));
}
const ids = (fs: Finding[], check: string) => fs.filter((f) => f.check === check);

describe('theme loading', () => {
  it('strips a wrapping folder from GitHub-style zips', () => {
    expect(findThemeRoot(['dawn-main/layout/theme.liquid', 'dawn-main/sections/a.liquid'])).toBe('dawn-main/');
    expect(findThemeRoot(['layout/theme.liquid'])).toBe('');
  });

  it('reads a zip and ignores non-theme files', () => {
    const zip = zipSync({
      'my-theme/layout/theme.liquid': strToU8('<html lang="en"></html>'),
      'my-theme/README.md': strToU8('hi'),
      'my-theme/assets/logo.png': new Uint8Array([1, 2, 3]),
    });
    const theme = themeFromZip('my-theme', zip);
    expect([...theme.files.keys()].sort()).toEqual(['assets/logo.png', 'layout/theme.liquid']);
    expect(theme.files.get('assets/logo.png')).toMatchObject({ binary: true, size: 3 });
  });

  it('parses JSON with comments and trailing commas but keeps // inside strings', () => {
    const text = '/* header */ {"url": "https://x.com", // note\n "a": [1,2,], }';
    expect(JSON.parse(stripJsonComments(text))).toEqual({ url: 'https://x.com', a: [1, 2] });
  });
});

describe('shopify changes', () => {
  it('flags legacy customer templates and a missing account component', () => {
    const r = run({ 'templates/customers/login.liquid': 'x', 'sections/header.liquid': '<header></header>' });
    expect(ids(r.findings, 'legacy-customer-templates')).toHaveLength(1);
    expect(ids(r.findings, 'missing-account-component')).toHaveLength(1);
  });

  it('accepts a header with <shopify-account>', () => {
    const r = run({ 'sections/header.liquid': '<shopify-account menu="customer-account-main-menu"></shopify-account>' });
    expect(ids(r.findings, 'missing-account-component')).toHaveLength(0);
  });

  it('flags Liquid the strict parser rejects', () => {
    const bad = [
      "{% if a && b %}{% endif %}",
      "{% if a and (b or c) %}{% endif %}",
      "{% render 'image', alt: image.alt | escape %}",
      "{% render 'icon' with style: 'lock' %}",
      "{% assign x = false or true %}",
      "{% case t %}{% when 'collection' and settings.x %}{% endcase %}",
      "{%- liquid\n  if a || b\n    echo 1\n  endif\n-%}",
    ];
    for (const code of bad) {
      const r = run({ 'snippets/s.liquid': code, 'sections/x.liquid': "{% render 's' %}" });
      expect(ids(r.findings, 'strict-liquid'), code).toHaveLength(1);
    }
  });

  it('does not flag valid Liquid, strings, comments or doc blocks', () => {
    const good = [
      "{% if a and b or c %}{% endif %}",
      "{% assign label = 'Tom && Jerry (2)' %}",
      "{% render 'image', image: image %}",
      "{% case t %}{% when 'a' or 'b' %}{% endcase %}",
      "{% comment %}{% if a && b %}{% endcomment %}",
      "{% doc %}@example {% render 'x', a: b | t %}{% enddoc %}",
      "{%- liquid\n  comment\n    settings: {a || b}\n  endcomment\n-%}",
    ];
    for (const code of good) {
      const r = run({ 'snippets/s.liquid': code, 'sections/x.liquid': "{% render 's' %}" });
      expect(ids(r.findings, 'strict-liquid'), code).toHaveLength(0);
    }
  });
});

describe('translations', () => {
  const base = {
    'locales/en.default.json': JSON.stringify({ general: { hello: 'Hello' } }),
    'locales/en.default.schema.json': JSON.stringify({ sections: { hero: { name: 'Hero' } } }),
  };

  it('finds storefront keys missing from the default locale and builds a fix', () => {
    const r = run({ ...base, 'sections/hero.liquid': "{{ 'general.hello' | t }} {{ 'products.add_to_cart' | t }}" + SCHEMA({ name: 't:sections.hero.name', presets: [{ name: 'Hero' }] }) });
    const missing = ids(r.findings, 'missing-storefront-translation');
    expect(missing.map((f) => f.title)).toEqual(['Missing translation: products.add_to_cart']);
    expect(missing[0].line).toBe(1);
    const fixed = JSON.parse(r.fixes['locales/en.default.json']);
    expect(fixed).toEqual({ general: { hello: 'Hello' }, products: { add_to_cart: 'Add to cart' } });
  });

  it('finds schema t: keys missing from the schema locale', () => {
    const r = run({ ...base, 'sections/hero.liquid': SCHEMA({ name: 't:sections.hero.name', settings: [{ type: 'text', id: 'h', label: 't:sections.hero.settings.heading.label' }], presets: [{ name: 'x' }] }) });
    expect(ids(r.findings, 'missing-schema-translation').map((f) => f.title)).toEqual(['Missing editor label: sections.hero.settings.heading.label']);
    expect(JSON.parse(r.fixes['locales/en.default.schema.json']).sections.hero.settings.heading.label).toBe('Label');
  });

  it('accepts plural objects as present', () => {
    const r = run({ 'locales/en.default.json': JSON.stringify({ cart: { items: { one: '1 item', other: '{{ count }} items' } } }), 'snippets/a.liquid': "{{ 'cart.items' | t: count: 2 }}", 'sections/x.liquid': "{% render 'a' %}" });
    expect(ids(r.findings, 'missing-storefront-translation')).toHaveLength(0);
  });

  it('groups incomplete languages into one finding', () => {
    const r = run({ ...base, 'locales/fr.json': '{}', 'locales/de.json': '{}' });
    const f = ids(r.findings, 'incomplete-locale');
    expect(f).toHaveLength(1);
    expect(f[0].title).toBe('2 storefront language files are incomplete');
  });

  it('reports a missing default locale and invalid locale JSON', () => {
    expect(ids(run({ 'snippets/a.liquid': "{{ 'a.b' | t }}" }).findings, 'missing-default-locale')).toHaveLength(1);
    expect(ids(run({ 'locales/en.default.json': '{ nope' }).findings, 'invalid-locale-json')).toHaveLength(1);
  });
});

describe('theme editor', () => {
  it('flags duplicate setting ids, duplicate block types and missing labels', () => {
    const r = run({
      'sections/a.liquid': SCHEMA({
        name: 'A',
        settings: [{ type: 'text', id: 'x', label: 'X' }, { type: 'text', id: 'x', label: 'X2' }, { type: 'checkbox', id: 'y' }, { type: 'header', content: 'Hi' }],
        blocks: [{ type: 'b', name: 'B' }, { type: 'b', name: 'B again' }],
        presets: [{ name: 'A' }],
      }),
    });
    expect(ids(r.findings, 'duplicate-setting-id')).toHaveLength(1);
    expect(ids(r.findings, 'duplicate-block-type')).toHaveLength(1);
    expect(ids(r.findings, 'setting-without-label')).toHaveLength(1);
  });

  it('flags sections no template, group, tag, preset or script can reach', () => {
    const files = {
      'sections/orphan.liquid': SCHEMA({ name: 'Orphan' }),
      'sections/placed.liquid': SCHEMA({ name: 'Placed' }),
      'sections/static.liquid': SCHEMA({ name: 'Static' }),
      'sections/fetched.liquid': SCHEMA({ name: 'Fetched' }),
      'templates/index.json': JSON.stringify({ sections: { main: { type: 'placed' } }, order: ['main'] }),
      'layout/theme.liquid': "<html lang='en'>{% section 'static' %}</html>",
      'assets/search.js': "fetch(`/search?section_id=fetched&q=${q}`)",
    };
    const r = analyze(themeFromText('t', files));
    expect(ids(r.findings, 'section-not-addable').map((f) => f.file)).toEqual(['sections/orphan.liquid']);
  });

  it('flags templates that reference a missing section, and broken schema JSON', () => {
    const r = run({
      'templates/product.json': JSON.stringify({ sections: { main: { type: 'main-product' }, a: { type: 'apps' } } }),
      'sections/bad.liquid': '{% schema %}{ "name": }{% endschema %}',
    });
    expect(ids(r.findings, 'missing-section-file').map((f) => f.title)).toEqual(['Missing section "main-product"']);
    expect(ids(r.findings, 'invalid-schema')).toHaveLength(1);
  });

  it('accepts schema JSON with comments, as Shopify does', () => {
    const r = run({ 'sections/a.liquid': '{% schema %}{ "name": "A", /* note */ "presets": [{"name":"A"}], }{% endschema %}' });
    expect(ids(r.findings, 'invalid-schema')).toHaveLength(0);
  });
});

describe('accessibility', () => {
  const snip = (code: string) => run({ 'snippets/s.liquid': code, 'sections/x.liquid': "{% render 's' %}" }).findings;

  it('flags images without alt, but not when Liquid prints attributes', () => {
    expect(ids(snip('<img src="a.png">'), 'img-missing-alt')).toHaveLength(1);
    expect(ids(snip('<img src="a.png" alt="">'), 'img-missing-alt')).toHaveLength(0);
    expect(ids(snip('<img src="a.png" {{ attrs }}>'), 'img-missing-alt')).toHaveLength(0);
    expect(ids(snip('<img src="{{ img | image_url }}" class="{% if x > 1 %}big{% endif %}">'), 'img-missing-alt')).toHaveLength(1);
  });

  it('checks that ARIA references point at real ids', () => {
    expect(ids(snip('<button aria-controls="menu">Menu</button>'), 'broken-aria-reference')).toHaveLength(1);
    expect(ids(snip('<button aria-controls="menu">Menu</button><ul id="menu"></ul>'), 'broken-aria-reference')).toHaveLength(0);
    expect(ids(snip('<button aria-controls="menu-{{ section.id }}">Menu</button>'), 'broken-aria-reference')).toHaveLength(0);
    expect(ids(snip("<h2 aria-labelledby=\"drawer-heading\"></h2>{% render 'heading', heading_id: 'drawer-heading' %}"), 'broken-aria-reference')).toHaveLength(0);
  });

  it('flags icon-only buttons without a name', () => {
    expect(ids(snip('<button type="button"><svg></svg></button>'), 'icon-only-control')).toHaveLength(1);
    expect(ids(snip("<button>{{- 'icon-info.svg' | inline_asset_content -}}</button>"), 'icon-only-control')).toHaveLength(1);
    expect(ids(snip('<button aria-label="Close"><svg></svg></button>'), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip('<button><svg></svg><span class="visually-hidden">Close</span></button>'), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip('<button><span title="Close"><svg></svg></span></button>'), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip("<a href=\"/\"><svg></svg>{{ 'general.home' | t }}</a>"), 'icon-only-control')).toHaveLength(0);
  });

  it('flags positive tabindex, missing lang and disabled zoom', () => {
    const r = analyze(themeFromText('t', { 'layout/theme.liquid': '<html><head><meta name="viewport" content="width=device-width, maximum-scale=1"></head><div tabindex="2"></div></html>' }));
    expect(ids(r.findings, 'html-missing-lang')).toHaveLength(1);
    expect(ids(r.findings, 'zoom-disabled')).toHaveLength(1);
    expect(ids(r.findings, 'positive-tabindex')).toHaveLength(1);
  });
});

describe('clutter', () => {
  it('flags snippets nothing renders', () => {
    const r = run({ 'snippets/used.liquid': 'a', 'snippets/old.liquid': 'b', 'sections/x.liquid': "{% render 'used' %}" });
    expect(ids(r.findings, 'unused-snippet').map((f) => f.file)).toEqual(['snippets/old.liquid']);
  });

  it('treats assets named by a Liquid prefix as used', () => {
    const r = run({
      'assets/icon-heart.svg': '<svg/>',
      'assets/old.css': 'a{}',
      'snippets/icon.liquid': "{{ icon | prepend: 'icon-' | append: '.svg' | inline_asset_content }}",
      'sections/x.liquid': "{% render 'icon' %}",
    });
    expect(ids(r.findings, 'unused-asset').map((f) => f.file)).toEqual(['assets/old.css']);
  });

  it('flags heavy assets', () => {
    const theme = themeFromText('t', { 'layout/theme.liquid': "<html lang='en'>{{ 'app.js' | asset_url }}</html>", 'assets/app.js': 'x'.repeat(600 * 1024) });
    const f = ids(analyze(theme).findings, 'large-asset');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warning');
  });
});

describe('scoring and report', () => {
  const f = (check: string, severity: Finding['severity']): Finding => ({ check, severity, category: 'clutter', title: '', message: '' });

  it('scores a clean theme 100 and caps each check', () => {
    expect(score([])).toBe(100);
    expect(score(Array(50).fill(f("a", "critical")))).toBe(88);
    expect(score(Array(500).fill(f('a', 'info')))).toBe(97);
    expect(grade(92)).toBe('A');
    expect(grade(40)).toBe('F');
  });

  it('sorts critical first and renders Markdown', () => {
    const r = run({ 'templates/customers/login.liquid': 'x', 'locales/en.default.json': '{', 'snippets/old.liquid': '' });
    expect(r.findings[0].severity).toBe('critical');
    const md = toMarkdown(r);
    expect(md).toContain('# Theme X-ray report: test');
    expect(md).toContain('## Shopify changes');
    expect(md).toContain('templates/customers/login.liquid');
  });
});

describe('hardening (from code review)', () => {
  const snip = (code: string) => run({ 'snippets/s.liquid': code, 'sections/x.liquid': "{% render 's' %}" }).findings;

  it('stays fast on adversarial input', () => {
    const inputs = [
      '<img ' + '{{a}}'.repeat(5000),
      '<a ' + '{%a%}'.repeat(5000),
      '<button'.repeat(30000),
      '<img '.repeat(40000),
      '{%'.repeat(100000),
      '{%#'.repeat(70000),
      '{% comment %}'.repeat(15000),
      ' aria-controls="'.repeat(12000),
      "{{ 'a.b' | t }}\n".repeat(20000),
      '<button><svg>'.repeat(15000) + '</button>',
      '{{'.repeat(100000),
    ];
    for (const code of inputs) {
      const t = performance.now();
      snip(code);
      expect(performance.now() - t, code.slice(0, 20)).toBeLessThan(1500);
    }
  });

  it('does not let theme keys pollute Object.prototype', () => {
    const r = run({ 'locales/en.default.json': '{}', 'snippets/a.liquid': "{{ '__proto__.polluted' | t }} {{ 'constructor.prototype.x' | t }}", 'sections/x.liquid': "{% render 'a' %}" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(ids(r.findings, 'missing-storefront-translation')).toHaveLength(0);
  });

  it('ignores zip entries that try to escape the theme folder', () => {
    const zip = zipSync({
      'layout/theme.liquid': strToU8('<html lang="en"></html>'),
      'locales/../../escaped.default.json': strToU8('{}'),
    });
    expect([...themeFromZip('t', zip).files.keys()]).toEqual(['layout/theme.liquid']);
  });

  it('does not inflate binary or oversized files from a zip', () => {
    const big = new Uint8Array(LIMITS.maxTextFile + 10);
    const zip = zipSync({ 'layout/theme.liquid': strToU8('<html lang="en"></html>'), 'assets/huge.css': big, 'assets/photo.jpg': big });
    const theme = themeFromZip('t', zip);
    expect(theme.files.get('assets/huge.css')).toMatchObject({ binary: true, text: '', size: big.length });
    expect(theme.files.get('assets/photo.jpg')).toMatchObject({ binary: true, size: big.length });
  });

  it('treats non-object locale files and deep nesting safely', () => {
    expect(ids(run({ 'locales/en.default.json': '"hi"', 'snippets/a.liquid': "{{ 'a.b' | t }}" }).findings, 'invalid-locale-json')).toHaveLength(1);
    const deep = '{"a":'.repeat(5000) + '1' + '}'.repeat(5000);
    expect(() => run({ 'locales/en.default.json': deep, 'locales/fr.json': '{}' })).not.toThrow();
  });

  it('avoids the reported false positives', () => {
    expect(ids(snip('<button><svg aria-label="Close"></svg></button>'), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip('<button><svg><title>Close</title></svg></button>'), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip(`<a href="/cart"><img src="{{ 'icon-cart.svg' | asset_url }}" alt="Cart"></a>`), 'icon-only-control')).toHaveLength(0);
    expect(ids(snip('<script>const t = `<img src="x">`; el.setAttribute("aria-controls", "x");</script>'), 'img-missing-alt')).toHaveLength(0);
    expect(ids(snip('<!-- <img src="old.png"> -->'), 'img-missing-alt')).toHaveLength(0);
    expect(ids(snip('<div data-tabindex="2"></div>'), 'positive-tabindex')).toHaveLength(0);
    expect(ids(snip('{% raw %}{% if a && b %}{% endraw %}'), 'strict-liquid')).toHaveLength(0);
    const layout = (html: string) => analyze(themeFromText('t', { 'layout/theme.liquid': html })).findings;
    expect(ids(layout('<html lang="en"><meta name="viewport" content="width=device-width, maximum-scale=1.5"></html>'), 'zoom-disabled')).toHaveLength(0);
    expect(ids(layout('<html {{ html_attrs }}></html>'), 'html-missing-lang')).toHaveLength(0);
  });

  it('reads the real schema, not a commented-out one, and rejects array schemas', () => {
    const r = run({
      'sections/a.liquid': '{% comment %}{% schema %}{ "name": }{% endschema %}{% endcomment %}' + SCHEMA({ name: 'A', presets: [{ name: 'A' }] }),
      'sections/b.liquid': '{% schema %}[]{% endschema %}',
    });
    expect(ids(r.findings, 'invalid-schema').map((f) => f.file)).toEqual(['sections/b.liquid']);
    expect(ids(r.findings, 'missing-schema-name')).toHaveLength(0);
  });

  it('checks duplicate ids in settings_schema.json across groups', () => {
    const r = run({ 'config/settings_schema.json': JSON.stringify([{ name: 'A', settings: [{ type: 'color', id: 'c', label: 'C' }] }, { name: 'B', settings: [{ type: 'color', id: 'c', label: 'C2' }] }]) });
    expect(ids(r.findings, 'duplicate-setting-id')).toHaveLength(1);
  });
});
