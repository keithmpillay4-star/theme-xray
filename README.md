# Theme X-ray

[![CI](https://github.com/keithmpillay4-star/theme-xray/actions/workflows/ci.yml/badge.svg)](https://github.com/keithmpillay4-star/theme-xray/actions/workflows/ci.yml)

**A free, private health check for Shopify themes.** Drop in a theme zip and get a plain-English report in seconds: Shopify deprecations, missing translations, theme editor problems, accessibility gaps and dead code. Where it can, it writes the fix for you.

**[Try it in your browser →](https://keithmpillay4-star.github.io/theme-xray/)** · [Demo report](https://keithmpillay4-star.github.io/theme-xray/#demo)

![Theme X-ray report for a demo theme](docs/screenshot-report.png)

- **Private by design.** Everything runs in your browser. Your theme is never uploaded anywhere.
- **For merchants and developers.** Merchants get a readable report with no code or app install. Developers get file and line numbers, a Markdown report for client emails or GitHub issues, and a CLI for CI.
- **Fixes, not just warnings.** Missing translation keys come back as ready-to-use locale files.

## Why this exists

Shopify developers and merchants keep running into the same problems, and the official tooling either does not cover them or only runs from a terminal:

| Problem | Evidence | What Theme X-ray does |
|---|---|---|
| Legacy customer accounts are deprecated, with a sunset date still to come | [Shopify changelog, Feb 2026](https://shopify.dev/changelog/legacy-customer-accounts-are-deprecated) | Finds the old `templates/customers/*` files |
| The Theme Store now requires `<shopify-account>` in the header | [Shopify changelog, Jul 2026](https://shopify.dev/changelog/the-shopify-account-component-for-customer-accounts-is-now-a-theme-store-requirement) | Flags themes without it |
| Shopify is moving every theme to stricter Liquid parsing | [Strict Liquid migration guide](https://shopify.dev/docs/storefronts/themes/tools/strict-liquid-migration) | Finds the patterns the strict parser rejects |
| "Translation missing" on live stores after theme changes | [Community](https://community.shopify.com/t/translation-missing-error/348855) [threads](https://community.shopify.com/t/missing-translation-error-after-theme-update/324827) | Finds missing keys and generates the fixed locale files |
| Broken ARIA references in Dawn-based themes | [Community thread](https://community.shopify.com/t/dawn-theme-has-16-broken-aria-references-accessibility-issue/581695) | Checks every `aria-*` reference resolves to a real id |

It found real issues in Shopify's own reference themes: an icon-only button with no accessible name in Dawn's cart, and `aria-controls`/`aria-describedby` attributes in Horizon that point at ids that do not exist.

## What it checks

| Category | Checks |
|---|---|
| **Shopify changes** | Legacy customer account templates · missing `<shopify-account>` component · Liquid that fails strict parsing (`&&`/`\|\|`, parentheses in conditions, filters or conditions inside `render` arguments, `with` plus key/value, logic in `assign`, `and` in `when`) |
| **Translations** | Storefront `\| t` keys missing from the default locale · schema `t:` labels missing from the `.schema.json` locale · missing default locale · invalid locale JSON · languages behind the default |
| **Theme editor** | Broken `{% schema %}` JSON · duplicate setting ids · duplicate block types · sections merchants can never add · JSON templates that use a missing section · sections without a name · settings without a label |
| **Accessibility** | Images without `alt` · ARIA references to missing ids · icon-only buttons and links with no name · positive `tabindex` · `<html>` without `lang` · viewport that blocks zoom |
| **Clutter** | Snippets nothing renders · assets nothing references · heavy images, scripts and stylesheets |

Each finding comes with why it matters, how to fix it, a link to the docs, and the file and line. The score starts at 100. Critical issues cost 6 points, warnings 2 and notes 0.5, and each check has a cap so one noisy check cannot sink the grade.

Theme X-ray complements Shopify's [Theme Check](https://shopify.dev/docs/storefronts/themes/tools/theme-check), which lints Liquid syntax in your editor. Theme X-ray focuses on platform changes, merchant-facing problems and plain-English explanations, and it needs no setup.

## Use it

### In the browser (merchants and developers)

1. In Shopify admin, go to **Online Store → Themes**.
2. Next to your theme, click **⋯ → Download theme file**. Shopify emails you a link to a zip.
3. Drop the zip on **[the Theme X-ray page](https://keithmpillay4-star.github.io/theme-xray/)**.

GitHub zips (with a wrapping folder) work too.

### From the command line

```bash
git clone https://github.com/keithmpillay4-star/theme-xray.git
cd theme-xray
npm install          # also builds the CLI
node cli/theme-xray.mjs path/to/theme            # folder or .zip
node cli/theme-xray.mjs path/to/theme --markdown > report.md
node cli/theme-xray.mjs path/to/theme --fix-dir fixes   # writes fixed locale files
```

| Option | Meaning |
|---|---|
| `--json` | Print the full report as JSON |
| `--markdown` | Print the report as Markdown |
| `--fix-dir <dir>` | Write generated fix files into `<dir>` |
| `--fail-on <level>` | Exit with code 1 if any finding is at least `critical` (default), `warning` or `info`. Use it in CI. |

![Theme X-ray in a terminal](docs/screenshot-cli.png)

## Develop

```bash
npm install
npm run dev        # web app at http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # typecheck and build the static site into dist/
```

Requires Node 20 or newer. The only runtime dependency is [fflate](https://github.com/101arrowz/fflate) for reading zips.

```
src/core/theme.ts        load a theme from a zip or folder, Liquid/JSON helpers
src/core/checks/*.ts     one file per category; each check has an id, why, fix and docs link
src/core/markdown.ts     shareable Markdown report
src/main.ts              the web app (no framework)
src/cli.ts               the command-line tool
demo-theme/              a small theme with deliberate problems, used by "Try the demo"
tests/                   unit tests for every check, including false-positive cases
```

Adding a check: add its `CheckInfo` to the `info` array of the right category file, push `Finding`s from `run()`, and add a test with one failing and one passing example.

Contributions are welcome, especially false positives from real themes. Please open an issue with a minimal Liquid snippet.

## Licence

MIT © Keith Pillay. Not affiliated with or endorsed by Shopify. Shopify is a trademark of Shopify Inc.
