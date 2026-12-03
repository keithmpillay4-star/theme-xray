import { maskComments, scanTags } from './theme';

export interface LiquidTag {
  /** Tag body without the {% %} delimiters, e.g. "if a and b". */
  body: string;
  /** Offset of the tag (or the line inside a {% liquid %} tag) in the file. */
  index: number;
}

/**
 * Every Liquid tag in a file, with {% liquid %} blocks split into one tag per line.
 * Comments, doc and raw blocks are skipped.
 */
export function liquidTags(text: string): LiquidTag[] {
  const out: LiquidTag[] = [];
  for (const tag of scanTags(maskComments(text))) {
    const inner = tag.inner;
    const lead = /^\s*liquid\b/.exec(inner);
    if (lead) {
      let pos = tag.innerStart + lead[0].length;
      let skipUntil: string | null = null;
      for (const line of inner.slice(lead[0].length).split('\n')) {
        const trimmed = line.trim();
        const word = trimmed.split(/\s/)[0];
        if (skipUntil) {
          if (word === skipUntil) skipUntil = null;
        } else if (word === 'comment' || word === 'doc') {
          skipUntil = 'end' + word;
        } else if (trimmed && !trimmed.startsWith('#')) {
          out.push({ body: trimmed, index: pos + line.indexOf(trimmed) });
        }
        pos += line.length + 1;
      }
    } else {
      const body = inner.trim();
      if (body && !body.startsWith('#')) out.push({ body, index: tag.innerStart + inner.indexOf(body) });
    }
  }
  return out;
}

/** Replace string literal contents with nothing so operators inside strings are ignored. */
export function stripStrings(s: string): string {
  return s.replace(/'[^']*'|"[^"]*"/g, "''");
}

/** Names of snippets referenced with render/include, plus whether any dynamic render exists. */
export function renderedSnippets(text: string): { names: Set<string>; dynamic: boolean } {
  const names = new Set<string>();
  let dynamic = false;
  for (const tag of liquidTags(text)) {
    const m = /^(render|include)\s+(\S+)/.exec(tag.body);
    if (!m) continue;
    const arg = m[2].replace(/,$/, '');
    const lit = /^['"]([^'"]+)['"]$/.exec(arg);
    if (lit) names.add(lit[1]);
    else dynamic = true;
  }
  return { names, dynamic };
}
