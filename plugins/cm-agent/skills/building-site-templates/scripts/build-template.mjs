#!/usr/bin/env node
// Builds a cms-template/ folder from extracted styles. No dependencies — runs on any Node 18+.
//
// Usage:
//   node build-template.mjs <input.json> [--out cms-template] [--owner own|client|other]
//                           [--date YYYY-MM-DD] [--force]
//   node build-template.mjs --self-test
//
// <input.json> is either the JSON the from-website.md script returns, or a token map
// (see references/from-stylesheets.md). The result is validated before it is reported.
// Exit 0 = written and valid. Exit 1 = bad input, refused overwrite, or validation errors.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REQUIRED_TOKENS, validateTemplate, report, isAllowedFontHref } from './validate-template.mjs';

const DEFAULTS = {
  text: '#1a1a1a', background: '#ffffff', link: '#2b5cd6', accent: null, rule: '#d8d8d8',
  'font-body': 'system-ui, sans-serif', 'font-heading': null,
  'size-body': '1rem', 'size-h1': '2.25rem', 'size-h2': '1.75rem', 'size-h3': '1.375rem',
  'line-height': '1.6', 'content-width': '40rem', 'block-space': '1.5rem',
};
const OPTIONAL = {
  heading: (t) => t.text, muted: (t) => t.text, 'on-accent': () => '#ffffff',
  'font-mono': () => 'ui-monospace, monospace', 'code-background': () => '#f5f5f5',
  'size-small': () => '0.875em', radius: () => '0',
};
const OWNERS = ['own', 'client', 'other'];
const GENERIC = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'];
const SYSTEM = new Set([
  ...GENERIC, '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'helvetica', 'helvetica neue',
  'arial', 'georgia', 'times', 'times new roman', 'verdana', 'tahoma', 'trebuchet ms',
  'menlo', 'monaco', 'consolas', 'courier', 'courier new', 'sf mono', 'sf pro text',
]);

// Rule selectors for each component's source-specific declarations.
const OVERRIDE_SELECTOR = {
  heading: '.cm-heading', paragraph: '.cm-paragraph', link: '.cm-content a:not(.cm-button)',
  list: '.cm-list', quote: '.cm-quote', callout: '.cm-callout',
  image: '.cm-image img, .cm-gallery img', button: '.cm-content a.cm-button, .cm-button',
  divider: '.cm-divider', code: '.cm-code',
};

const split = (stack) => stack.split(',').map((s) => s.trim()).filter(Boolean);
const unquote = (s) => s.replace(/^['"]|['"]$/g, '');

/**
 * rgb()/rgba() -> #rrggbb. Transparent -> null. Anything else is returned unchanged.
 * Partial alpha is composited over `over` (#rrggbb), so faint text stays faint and
 * contrast is measured on what the reader sees.
 */
export function toHex(value, over = '#ffffff') {
  if (typeof value !== 'string') return null;
  const m = value.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/);
  if (!m) return value === 'transparent' ? null : value;
  const a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  if (a === 0) return null;
  const base = [1, 3, 5].map((i) => parseInt(over.slice(i, i + 2), 16));
  return `#${[m[1], m[2], m[3]].map((n, i) => Math.round(Math.min(a, 1) * Number(n) + (1 - Math.min(a, 1)) * base[i])
    .toString(16).padStart(2, '0')).join('')}`;
}

/** Makes sure a font stack ends in a generic family, guessing one from the first name. */
export function withGeneric(stack) {
  const parts = split(stack);
  if (parts.some((p) => GENERIC.includes(unquote(p).toLowerCase()))) return parts.join(', ');
  const first = unquote(parts[0] ?? '').toLowerCase();
  const guess = /mono|code|courier|consol/.test(first) ? 'monospace'
    : /serif/.test(first) && !/sans/.test(first) ? 'serif' : 'sans-serif';
  return [...parts, guess].join(', ');
}

function googleFamilies(href) {
  try {
    return new URL(href).searchParams.getAll('family').map((f) => f.split(':')[0].trim().toLowerCase());
  } catch {
    return [];
  }
}

const px = (v) => (typeof v === 'string' && v.endsWith('px') ? parseFloat(v) : NaN);
const isNone = (style) => !style || style === 'none' || style === 'hidden';
const border = (w, s, hex) => (isNone(s) || px(w) === 0 ? null : `${w} ${s} ${hex}`);
const box = (r, ...sides) => {
  const vals = sides.map((s) => r[s]);
  return vals.every((v) => v === '0px') ? null : vals.join(' ');
};

/** Turns the from-website.md extract into a token map. */
export function fromWebsite(extract) {
  const c = extract.container ?? {};
  const r = extract.roles ?? {};
  const head = r.h2 ?? r.h1 ?? r.h3;
  const t = {};
  // The paragraph's own typography wins over the container's: that is the article text.
  const p = r.paragraph ?? {};
  t.background = toHex(c.backgroundColor);
  const col = (v) => toHex(v, t.background ?? '#ffffff');
  t.text = col(p.color ?? c.color);
  t.link = col(r.link?.color);
  t.accent = col(r.button?.backgroundColor);
  if (r.divider && !isNone(r.divider.borderTopStyle)) t.rule = col(r.divider.borderTopColor);
  t['font-body'] = p.fontFamily ?? c.fontFamily;
  t['font-heading'] = head?.fontFamily;
  t['size-body'] = r.paragraph?.fontSize ?? c.fontSize;
  for (const h of ['h1', 'h2', 'h3']) t[`size-${h}`] = r[h]?.fontSize;
  const lh = px((r.paragraph ?? c).lineHeight) / px((r.paragraph ?? c).fontSize);
  if (Number.isFinite(lh)) t['line-height'] = String(Math.round(lh * 100) / 100);
  if (c.maxWidth && c.maxWidth !== 'none') t['content-width'] = c.maxWidth;
  else if (c.contentWidth) t['content-width'] = `${c.contentWidth}px`;
  const space = Math.max(px(r.paragraph?.marginBottom) || 0, px(r.paragraph?.marginTop) || 0);
  if (space > 0) t['block-space'] = `${space}px`;
  t.heading = col(head?.color);
  t.muted = col(r.caption?.color);
  t['on-accent'] = t.accent ? col(r.button?.color) : undefined;
  t['font-mono'] = r.code?.fontFamily;
  t['code-background'] = col(r.code?.backgroundColor);
  t['size-small'] = r.caption?.fontSize;
  if (r.image && r.image.borderRadius !== '0px') t.radius = r.image.borderRadius;

  const comp = {};
  const set = (name, prop, value) => {
    if (value === null || value === undefined || value === '') return;
    (comp[name] ??= {})[prop] = value;
  };
  if (head) {
    set('heading', 'font-weight', head.fontWeight);
    if (head.letterSpacing !== 'normal') set('heading', 'letter-spacing', head.letterSpacing);
    if (head.textTransform !== 'none') set('heading', 'text-transform', head.textTransform);
  }
  if (r.link) set('link', 'text-decoration-line', r.link.textDecorationLine);
  if (r.list) set('list', 'padding-left', r.list.paddingLeft);
  if (r.quote) {
    set('quote', 'border-left', border(r.quote.borderLeftWidth, r.quote.borderLeftStyle, col(r.quote.borderLeftColor)));
    set('quote', 'padding', box(r.quote, 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'));
    set('quote', 'font-style', r.quote.fontStyle);
    set('quote', 'color', col(r.quote.color));
  }
  if (r.callout) {
    set('callout', 'background-color', col(r.callout.backgroundColor));
    set('callout', 'border-left', border(r.callout.borderLeftWidth, r.callout.borderLeftStyle, col(r.callout.borderLeftColor)));
    set('callout', 'padding', box(r.callout, 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'));
    set('callout', 'border-radius', r.callout.borderRadius === '0px' ? null : r.callout.borderRadius);
  }
  if (r.button) {
    set('button', 'padding', box(r.button, 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'));
    set('button', 'border-radius', r.button.borderRadius);
    set('button', 'font-weight', r.button.fontWeight);
  }
  if (r.code) {
    set('code', 'padding', box(r.code, 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'));
    set('code', 'border-radius', r.code.borderRadius === '0px' ? null : r.code.borderRadius);
    set('code', 'font-size', r.code.fontSize);
  }

  // A role the page did not have becomes an unstyled component.
  const missing = [];
  if (!r.h1 && !r.h2 && !r.h3) missing.push('heading');
  for (const [role, names] of [
    ['paragraph', ['paragraph']], ['list', ['list']], ['quote', ['quote']], ['callout', ['callout']],
    ['image', ['image', 'gallery']], ['button', ['button']], ['divider', ['divider']], ['code', ['code']],
  ]) if (!r[role]) missing.push(...names);

  return {
    source: extract.source ?? { kind: 'website' },
    tokens: Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null && v !== undefined)),
    fonts: extract.fonts ?? [],
    components: comp,
    unstyled: missing,
  };
}

function fontEntries(tokens, inputFonts) {
  const google = inputFonts.filter((f) => isAllowedFontHref(f?.href) && new URL(f.href).hostname === 'fonts.googleapis.com');
  const declared = new Map(inputFonts.filter((f) => f?.family).map((f) => [f.family.toLowerCase(), f]));
  const out = [];
  const seen = new Set();
  for (const key of ['font-body', 'font-heading', 'font-mono']) {
    const parts = split(tokens[key]);
    const family = unquote(parts[0] ?? '');
    const lc = family.toLowerCase();
    if (!family || seen.has(lc)) continue;
    seen.add(lc);
    const fallback = withGeneric(parts.slice(1).join(', ') || 'sans-serif');
    if (SYSTEM.has(lc)) {
      out.push({ family, source: 'system', fallback });
      continue;
    }
    const link = google.find((f) => googleFamilies(f.href).includes(lc));
    if (link) {
      out.push({ family, source: 'google', href: link.href, fallback });
    } else {
      const d = declared.get(lc);
      out.push({ family, source: d?.source === 'local' ? 'local' : 'other', fallback });
    }
  }
  return out;
}

/**
 * @param {object} input  a from-website extract or a token map
 * @returns {{files: Record<string,string>, meta: object}}
 */
export function buildTemplate(input, { owner, date } = {}) {
  if (input === null || typeof input !== 'object') throw new Error('Input must be a JSON object.');
  let map;
  if (input.roles && input.container) map = fromWebsite(input);
  else if (input.tokens && typeof input.tokens === 'object') map = input;
  else throw new Error('Input is neither a from-website extract (container, roles) nor a token map (tokens).');

  // Values are written into CSS that is later inlined in a <style> element: refuse anything that
  // could end a declaration, a rule or the element. Fixes values like "red; background: url(x)".
  const unsafe = /[<>{};\\]/;
  for (const [k, v] of Object.entries(map.tokens)) {
    if (v != null && (!['string', 'number'].includes(typeof v) || unsafe.test(String(v)))) throw new Error(`tokens.${k} "${v}" is not a string or number, or contains < > { } ; or \\, which CSS values here may not.`);
  }
  for (const [name, decls] of Object.entries(map.components ?? {})) {
    for (const [prop, v] of Object.entries(decls ?? {})) {
      if (!/^[a-z-]+$/.test(prop) || (v != null && (!['string', 'number'].includes(typeof v) || unsafe.test(String(v))))) {
        throw new Error(`components.${name}.${prop} "${v}" is not a plain CSS declaration.`);
      }
    }
  }

  const tokens = {};
  const defaulted = [];
  for (const name of REQUIRED_TOKENS) {
    const v = map.tokens[name];
    if (typeof v === 'string' && v.trim()) tokens[name] = v.trim();
    else defaulted.push(name);
  }
  for (const name of defaulted) tokens[name] = DEFAULTS[name];
  tokens.accent ??= tokens.link;
  tokens['font-heading'] ??= tokens['font-body'];
  for (const [name, fallback] of Object.entries(OPTIONAL)) {
    const v = map.tokens[name];
    tokens[name] = typeof v === 'string' && v.trim() ? v.trim() : fallback(tokens);
  }
  for (const key of ['font-body', 'font-heading', 'font-mono']) tokens[key] = withGeneric(tokens[key]);

  const fonts = fontEntries(tokens, Array.isArray(map.fonts) ? map.fonts : []);
  const comp = map.components ?? {};
  const unstyled = [...new Set(map.unstyled ?? [])];

  const tokensCss = `/* Content-area tokens for the composer preview. Built ${date}. */\n:root {\n${
    Object.entries(tokens).map(([k, v]) => `  --cm-${k}: ${v};`).join('\n')}\n}\n`;

  const base = `/* One rule set per class in the template contract (references/template-format.md). */
.cm-content { box-sizing: content-box; max-width: var(--cm-content-width); margin: 0 auto; padding: 0 1rem;
  color: var(--cm-text); background: var(--cm-background); font-family: var(--cm-font-body);
  font-size: var(--cm-size-body); line-height: var(--cm-line-height); }
.cm-content > * { margin-top: 0; margin-bottom: 0; }
.cm-content > * + * { margin-top: var(--cm-block-space); }
.cm-content a { color: var(--cm-link); }
.cm-content a:focus-visible { outline: 3px solid var(--cm-link); outline-offset: 2px; }
.cm-content code { font-family: var(--cm-font-mono); font-size: 0.9em; }
.cm-heading { font-family: var(--cm-font-heading); color: var(--cm-heading); line-height: 1.25; }
h1.cm-heading { font-size: var(--cm-size-h1); }
h2.cm-heading { font-size: var(--cm-size-h2); }
h3.cm-heading { font-size: var(--cm-size-h3); }
.cm-paragraph { overflow-wrap: break-word; }
.cm-list { padding-left: 1.5em; }
.cm-list li + li { margin-top: 0.25em; }
.cm-quote { margin-left: 0; margin-right: 0; padding-left: 1em; border-left: 4px solid var(--cm-accent); }
.cm-quote p { margin: 0; }
.cm-quote cite { display: block; margin-top: 0.5em; font-size: var(--cm-size-small); font-style: normal; color: var(--cm-muted); }
.cm-callout { padding: 1rem 1.25rem; border: 1px solid var(--cm-rule); border-left: 4px solid var(--cm-accent); border-radius: var(--cm-radius); }
.cm-callout p { margin: 0; }
.cm-image, .cm-gallery { margin-left: 0; margin-right: 0; }
.cm-image img, .cm-gallery img { display: block; max-width: 100%; height: auto; border-radius: var(--cm-radius); }
.cm-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.75rem; }
.cm-gallery figcaption { grid-column: 1 / -1; }
.cm-image figcaption, .cm-gallery figcaption { margin-top: 0.5em; font-size: var(--cm-size-small); color: var(--cm-muted); }
.cm-video, .cm-audio, .cm-embed { margin-left: 0; margin-right: 0; padding: 1.5rem; border: 1px dashed var(--cm-rule);
  border-radius: var(--cm-radius); text-align: center; font-size: var(--cm-size-small); color: var(--cm-muted); }
.cm-video p, .cm-audio p, .cm-embed p { margin: 0; }
.cm-button { display: inline-block; padding: 0.6em 1.2em; border-radius: var(--cm-radius);
  background: var(--cm-accent); color: var(--cm-on-accent); text-decoration: none; }
.cm-content a.cm-button { color: var(--cm-on-accent); text-decoration: none; }
.cm-divider { border: 0; border-top: 1px solid var(--cm-rule); }
.cm-code { padding: 1rem; overflow-x: auto; border-radius: var(--cm-radius); background: var(--cm-code-background);
  font-family: var(--cm-font-mono); line-height: 1.5; }
.cm-code code { font-size: inherit; }
`;
  const overrides = Object.entries(comp)
    .filter(([name, decls]) => OVERRIDE_SELECTOR[name] && decls && Object.keys(decls).length)
    .map(([name, decls]) => `${OVERRIDE_SELECTOR[name]} { ${Object.entries(decls).map(([p, v]) => `${p}: ${v};`).join(' ')} }`)
    .join('\n');
  const componentsCss = overrides ? `${base}\n/* From the site's own ${name(map.source)}. */\n${overrides}\n` : base;

  const meta = {
    version: 1,
    created: date,
    source: map.source ?? { kind: 'unknown' },
    owner: owner ?? map.owner ?? 'unanswered',
    contentWidth: tokens['content-width'],
    fonts,
    unstyled,
    defaulted,
  };
  return {
    files: {
      'tokens.css': tokensCss,
      'components.css': componentsCss,
      'shell.html': '<div class="cm-content">\n<!-- cm:blocks -->\n</div>\n',
      'template.json': `${JSON.stringify(meta, null, 2)}\n`,
    },
    meta,
  };
}

function name(source) {
  return { website: 'article styles', stylesheets: 'stylesheets', 'design-system': 'design system', 'cms-sync': 'theme styles' }[source?.kind] ?? 'styles';
}

// --- self-test -----------------------------------------------------------------

function selfTest() {
  const failures = [];
  const expect = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? `: ${detail}` : ''}`); };
  const role = (o) => ({
    color: 'rgb(43, 43, 43)', backgroundColor: 'rgba(0, 0, 0, 0)', fontFamily: 'Lora, Georgia, serif',
    fontSize: '18px', fontWeight: '400', fontStyle: 'normal', lineHeight: '30.6px', letterSpacing: 'normal',
    textTransform: 'none', textDecorationLine: 'none', marginTop: '0px', marginBottom: '0px',
    paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px',
    borderTopWidth: '0px', borderTopStyle: 'none', borderTopColor: 'rgb(0, 0, 0)',
    borderLeftWidth: '0px', borderLeftStyle: 'none', borderLeftColor: 'rgb(0, 0, 0)',
    borderRadius: '0px', maxWidth: 'none', width: 'auto', ...o,
  });
  const extract = () => ({
    source: { kind: 'website', ref: 'https://example.com/post' },
    container: role({ backgroundColor: 'rgb(253, 251, 247)', maxWidth: '680px', contentWidth: 680 }),
    roles: {
      h1: role({ fontFamily: '"Brand Sans"', fontSize: '44px', color: 'rgb(29, 53, 87)', fontWeight: '700' }),
      h2: role({ fontFamily: '"Brand Sans"', fontSize: '30px', color: 'rgb(29, 53, 87)', fontWeight: '700' }),
      h3: role({ fontFamily: '"Brand Sans"', fontSize: '23px', color: 'rgb(29, 53, 87)', fontWeight: '700' }),
      paragraph: role({ marginBottom: '28px' }),
      link: role({ color: 'rgb(11, 110, 79)', textDecorationLine: 'underline' }),
      list: role({ paddingLeft: '28px' }),
      quote: role({ borderLeftWidth: '4px', borderLeftStyle: 'solid', borderLeftColor: 'rgb(231, 111, 81)', fontStyle: 'italic', paddingLeft: '20px' }),
      callout: null,
      image: role({ borderRadius: '8px' }),
      caption: role({ fontSize: '14px', color: 'rgb(107, 107, 107)' }),
      button: role({ backgroundColor: 'rgb(231, 111, 81)', color: 'rgb(255, 255, 255)', borderRadius: '999px', paddingTop: '12px', paddingRight: '22px', paddingBottom: '12px', paddingLeft: '22px' }),
      divider: role({ borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'rgb(224, 220, 211)' }),
      code: role({ fontFamily: '"Fira Code", Menlo, monospace', backgroundColor: 'rgb(244, 241, 234)' }),
    },
    fonts: [{ href: 'https://fonts.googleapis.com/css2?family=Lora:wght@400;700&display=swap' }, { href: 'https://fonts.googleapis.com/css2?family=Oswald' }],
  });
  const opts = { owner: 'own', date: '2026-12-20' };

  // 1. A website extract builds a valid template with the article's values.
  const web = buildTemplate(extract(), opts);
  const v = validateTemplate(web.files);
  expect('website: validates', v.errors.length === 0, v.errors.join(' | '));
  expect('website: text colour', web.files['tokens.css'].includes('--cm-text: #2b2b2b;'));
  expect('website: background walks to painted ancestor', web.files['tokens.css'].includes('--cm-background: #fdfbf7;'));
  expect('website: line height ratio', web.files['tokens.css'].includes('--cm-line-height: 1.7;'));
  expect('website: block space from paragraph margin', web.files['tokens.css'].includes('--cm-block-space: 28px;'));
  expect('website: quote border kept', web.files['components.css'].includes('border-left: 4px solid #e76f51;'));

  // 2. A Google Font keeps its link; only the families the article uses.
  const lora = web.meta.fonts.find((f) => f.family === 'Lora');
  expect('google font keeps href', lora?.source === 'google' && lora.href.includes('family=Lora'), JSON.stringify(lora));
  expect('unused google link dropped', !JSON.stringify(web.meta.fonts).includes('Oswald'));

  // 3. Any other font gets a fallback stack ending in a generic family.
  const brand = web.meta.fonts.find((f) => f.family === 'Brand Sans');
  expect('other font named with fallback', brand?.source === 'other' && brand.fallback === 'sans-serif' && !brand.href, JSON.stringify(brand));
  expect('heading stack gains a generic', web.files['tokens.css'].includes('--cm-font-heading: "Brand Sans", sans-serif;'));
  const fira = web.meta.fonts.find((f) => f.family === 'Fira Code');
  expect('mono font fallback', fira?.fallback === 'Menlo, monospace', JSON.stringify(fira));

  // 4. A role the page lacks is recorded, and still gets a neutral rule.
  expect('unstyled callout recorded', web.meta.unstyled.includes('callout'), JSON.stringify(web.meta.unstyled));
  expect('unstyled callout still has a rule', /\.cm-callout \{/.test(web.files['components.css']));
  expect('no contract-coverage warning', !v.warnings.some((w) => w.includes('contract-coverage')), v.warnings.join(' | '));

  // 5. A token map with gaps is filled with defaults and says so.
  const map = buildTemplate({ source: { kind: 'stylesheets', ref: 'global.css' }, tokens: { text: '#222222', background: '#ffffff', link: '#0055aa', 'font-body': 'Inter' } }, opts);
  expect('token map: validates', validateTemplate(map.files).errors.length === 0);
  expect('token map: accent defaults to link', map.files['tokens.css'].includes('--cm-accent: #0055aa;'));
  expect('token map: defaulted listed', map.meta.defaulted.includes('accent') && map.meta.defaulted.includes('size-h1'));
  expect('token map: text kept', map.files['tokens.css'].includes('--cm-text: #222222;'));

  // 6. A font host that is not allowed is dropped, never written.
  const typekit = buildTemplate({ tokens: { 'font-body': 'Proxima Nova, sans-serif' }, fonts: [{ family: 'Proxima Nova', href: 'https://use.typekit.net/abc.css' }] }, opts);
  expect('disallowed font href dropped', !typekit.files['template.json'].includes('typekit'));

  // 7. Transparent backgrounds never become a colour, and bad input is refused.
  expect('transparent is null', toHex('rgba(0, 0, 0, 0)') === null && toHex('rgb(255, 0, 170)') === '#ff00aa');
  expect('partial alpha composited', toHex('rgba(0, 0, 0, 0.5)', '#ffffff') === '#808080');
  const faint = fromWebsite({
    container: { color: 'rgba(0, 0, 0, 0.1)', backgroundColor: 'rgb(255, 255, 255)', fontFamily: 'Arial, sans-serif' },
    roles: {},
  });
  expect('faint text kept faint', faint.tokens.text === '#e6e6e6');
  const para = fromWebsite({
    container: { color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(255, 255, 255)', fontFamily: 'Arial, sans-serif' },
    roles: { paragraph: { color: 'rgb(43, 43, 43)', fontFamily: 'Merriweather, serif', fontSize: '18px' } },
  });
  expect('paragraph typography wins', para.tokens['font-body'] === 'Merriweather, serif' && para.tokens.text === '#2b2b2b');
  let threw = false;
  try { buildTemplate({ hello: 1 }, opts); } catch { threw = true; }
  expect('unknown input refused', threw);

  // 8. Values that could break out of CSS are refused; a data: font link is never kept.
  let refused = false;
  try { buildTemplate({ tokens: { text: '#000; } </style><script>x()</script>' } }, opts); } catch (err) { refused = /tokens\.text/.test(err.message); }
  expect('markup in a token refused', refused);
  refused = false;
  try { buildTemplate({ tokens: { text: '#000' }, components: { quote: { color: 'red; background: url(x)' } } }, opts); } catch (err) { refused = /components\.quote\.color/.test(err.message); }
  expect('declaration injection refused', refused);
  refused = false;
  try { buildTemplate({ tokens: { text: ['#000; } body { color: red'] } }, opts); } catch (err) { refused = /tokens\.text/.test(err.message); }
  expect('array token refused', refused);
  refused = false;
  try { buildTemplate({ tokens: { text: '#000' }, components: { quote: { color: ['red; x: y'] } } }, opts); } catch (err) { refused = /components\.quote\.color/.test(err.message); }
  expect('array declaration refused', refused);
  const dataFont = buildTemplate({ tokens: { 'font-body': 'X, serif' }, fonts: [{ family: 'X', href: 'data:text/css,fonts.googleapis.com{}' }] }, opts);
  expect('data: font link dropped', !dataFont.files['template.json'].includes('data:'));

  // 9. Option values: a missing value is a usage error, never swallowed.
  for (const argv of [['in.json', '--out'], ['in.json', '--out', '--force'], ['in.json', '--owner'], ['in.json', '--date']]) {
    let bad = false;
    try { parseArgs(argv); } catch { bad = true; }
    expect(`missing value refused: ${argv.join(' ')}`, bad);
  }
  expect('flags parse', parseArgs(['in.json', '--out', 'o', '--force']).out === 'o');

  if (failures.length) {
    for (const f of failures) console.error(`FAIL  ${f}`);
    console.error(`\n${failures.length} self-test failure(s).`);
    return 1;
  }
  console.log('OK    self-test passed (15 cases).');
  return 0;
}

// --- entry point ---------------------------------------------------------------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--force') args.force = true;
    else if (['--out', '--owner', '--date'].includes(a)) {
      const v = argv[(i += 1)];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value.`);
      args[a.slice(2)] = v;
    }
    else args._.push(a);
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--self-test') process.exit(selfTest());
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    process.exit(1);
  }
  const inputPath = args._[0];
  if (!inputPath) {
    console.error('ERROR Usage: node build-template.mjs <input.json> [--out cms-template] [--owner own|client|other] [--date YYYY-MM-DD] [--force]');
    process.exit(1);
  }
  if (args.owner !== undefined && !OWNERS.includes(args.owner)) {
    console.error(`ERROR --owner is "${args.owner}". Must be one of: ${OWNERS.join(', ')}.`);
    process.exit(1);
  }
  const date = args.date ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    console.error(`ERROR --date is "${date}". Use YYYY-MM-DD.`);
    process.exit(1);
  }
  const out = args.out ?? 'cms-template';
  if (existsSync(out) && !args.force) {
    console.error(`ERROR ${out} already exists. Ask the author before replacing it, then re-run with --force.`);
    process.exit(1);
  }
  let input;
  try {
    input = JSON.parse(readFileSync(inputPath, 'utf8'));
  } catch (err) {
    console.error(`ERROR Cannot read ${inputPath}: ${err.message}`);
    process.exit(1);
  }
  let built;
  try {
    built = buildTemplate(input, { owner: args.owner, date });
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    process.exit(1);
  }
  // Validate before writing, so a failed build never replaces a good template.
  const result = validateTemplate(built.files);
  if (result.errors.length) process.exit(report(out, result));
  mkdirSync(out, { recursive: true });
  for (const [f, content] of Object.entries(built.files)) writeFileSync(join(out, f), content);
  const { meta } = built;
  console.log(`Wrote ${out}/ from ${meta.source.kind}${meta.source.ref ? ` (${meta.source.ref})` : ''}.`);
  for (const f of meta.fonts) {
    if (f.source === 'other') console.log(`NOTE  ${f.family} cannot load in an artifact; the preview uses ${f.fallback}.`);
  }
  if (meta.unstyled.length) console.log(`NOTE  No source styles for: ${meta.unstyled.join(', ')}. Neutral values used.`);
  if (meta.defaulted.length) console.log(`NOTE  Defaulted tokens: ${meta.defaulted.join(', ')}.`);
  process.exit(report(out, result));
}
