#!/usr/bin/env node
// Validates a cms-template/ folder. No dependencies — runs on any Node 18+.
//
// Usage:
//   node validate-template.mjs [path/to/cms-template]   default: ./cms-template
//   node validate-template.mjs --self-test              check the validator itself
//
// Exit 0 = valid (warnings allowed). Exit 1 = errors, listed on stderr.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

export const FILES = ['tokens.css', 'components.css', 'shell.html', 'template.json'];

// One class per composer component, plus the container. See references/template-format.md.
export const CONTRACT = [
  'cm-content', 'cm-heading', 'cm-paragraph', 'cm-list', 'cm-quote', 'cm-callout',
  'cm-image', 'cm-gallery', 'cm-video', 'cm-audio', 'cm-embed', 'cm-button',
  'cm-divider', 'cm-code',
];

export const REQUIRED_TOKENS = [
  'text', 'background', 'link', 'accent', 'rule', 'font-body', 'font-heading',
  'size-body', 'size-h1', 'size-h2', 'size-h3', 'line-height', 'content-width',
  'block-space',
];

const CHROME = ['header', 'nav', 'footer', 'aside'];
const SHELL = /^\s*<(div|article|section|main)\s+class\s*=\s*"[^"<>&]*\bcm-content\b[^"<>&]*"\s*>\s*<!-- cm:blocks -->\s*<\/\1>\s*$/i;

// Hosts a Claude artifact may load fonts from. Anything else must be inlined or local.
const FONT_HOSTS = [
  { host: 'fonts.googleapis.com' },
  { host: 'fonts.gstatic.com' },
  { host: 'cdnjs.cloudflare.com' },
  { host: 'cdn.jsdelivr.net', path: '/npm/' },
  { host: 'unpkg.com' },
];

/** True when a URL needs no network (local or data:) or is on an allowed font host. */
export function isAllowedUrl(raw) {
  const url = raw.trim().replace(/^['"]|['"]$/g, '');
  if (url === '' || url.startsWith('#') || url.startsWith('data:')) return true;
  if (url.startsWith('//')) return isAllowedUrl(`https:${url}`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'https:') return false;
    return FONT_HOSTS.some((h) => u.hostname === h.host && (!h.path || u.pathname.startsWith(h.path)));
  }
  // Relative: must stay inside the template folder.
  if (url.startsWith('/')) return false;
  let depth = 0;
  for (const part of url.split(/[?#]/)[0].split('/')) {
    if (part === '..') depth -= 1; else if (part && part !== '.') depth += 1;
    if (depth < 0) return false;
  }
  return true;
}

/** A font stylesheet link: https on an allowed font host, nothing else (no data:, no relative). */
export function isAllowedFontHref(raw) {
  if (typeof raw !== 'string') return false;
  let u;
  try { u = new URL(raw.trim()); } catch { return false; }
  return u.protocol === 'https:'
    && FONT_HOSTS.some((h) => u.hostname === h.host && (!h.path || u.pathname.startsWith(h.path)));
}

// A small CSS tokenizer (CSS Syntax 3, only what URL loading depends on): comments are
// dropped, a string ends at its quote or before a newline, and url( opens a URL token
// only as a whole identifier. Whitespace, a quote or ( inside an unquoted url() makes
// it a bad URL, which a browser never loads and which runs to the next ). Reading the
// text exactly as a browser does is what stops a quote or comment from hiding a URL.
export function cssTokens(raw) {
  const text = raw.replace(/\r\n?|\f/g, '\n'); // CSS preprocessing: these all become newlines
  const out = [];
  let other = '';
  const flush = () => { if (other) out.push({ kind: 'other', value: other }); other = ''; };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close === -1 ? text.length : close + 2;
      other += ' ';
    } else if (ch === '"' || ch === "'") {
      flush();
      let j = i + 1;
      let value = '';
      while (j < text.length && text[j] !== ch && text[j] !== '\n') {
        if (text[j] === '\\') j += 1;
        value += text[j] ?? '';
        j += 1;
      }
      out.push({ kind: 'string', value });
      i = text[j] === ch ? j + 1 : j;
    } else if (/[\w-]/.test(ch) || ch > '\x7f') {
      let j = i;
      while (j < text.length && (/[\w-]/.test(text[j]) || text[j] > '\x7f')) j += 1;
      const ident = text.slice(i, j);
      if (ident.toLowerCase() === 'url' && text[j] === '(') {
        let k = j + 1;
        while (/\s/.test(text[k] ?? '')) k += 1;
        if (text[k] !== '"' && text[k] !== "'") {
          flush();
          let value = '';
          let bad = false;
          while (k < text.length && text[k] !== ')') {
            if (/\s/.test(text[k])) {
              while (/\s/.test(text[k] ?? '')) k += 1;
              if (k < text.length && text[k] !== ')') bad = true;
              continue;
            }
            if ('"\'('.includes(text[k])) bad = true;
            if (text[k] === '\\') k += 1;
            value += text[k] ?? '';
            k += 1;
          }
          if (!bad) out.push({ kind: 'url', value });
          i = k + 1;
          continue;
        }
      }
      other += ident;
      i = j;
    } else {
      other += ch;
      i += 1;
    }
  }
  flush();
  return out;
}

// Absolute or protocol-relative URLs a browser would read from CSS: every url() and
// string. A string that opens with a scheme counts, slashes or not: "https:host/x"
// loads from host when the page's own scheme differs. data: URLs are skipped.
// schemeStrings: false skips that string check, for HTML whose attribute values
// (meta names) look like schemes; its CSS has already passed with it on.
export function absoluteUrls(text, { schemeStrings = true } = {}) {
  const found = [];
  const slashes = (s) => s.matchAll(/(?:\b[a-z][a-z0-9+.-]*:)?\/\/[^\s"'()<>;,]+/gi);
  for (const { kind, value } of cssTokens(text)) {
    const body = value.trim();
    if (kind !== 'other' && /^data:/i.test(body)) continue;
    if (kind === 'url' && /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(body)) { found.push(body); continue; }
    if (kind === 'string' && schemeStrings && /^[a-z][a-z0-9+.-]*:\S/i.test(body)) { found.push(body); continue; }
    for (const m of slashes(kind === 'other' ? body.replace(/data:[^)\s]*/gi, 'data:') : body)) found.push(m[0]);
  }
  return found;
}

export const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every selector prelude in a stylesheet, skipping at-rule preludes. */
export function selectors(css) {
  const out = [];
  for (const m of stripComments(css).matchAll(/([^{}]+)\{/g)) {
    const prelude = m[1].trim();
    if (prelude && !prelude.startsWith('@')) out.push(prelude);
  }
  return out;
}

/** Custom properties declared anywhere in a stylesheet: { name: value }. */
export function customProperties(css) {
  const props = {};
  for (const m of stripComments(css).matchAll(/--cm-([a-z0-9-]+)\s*:\s*([^;{}]+)/gi)) {
    props[m[1].toLowerCase()] = m[2].trim();
  }
  return props;
}

function urlsIn(text, isHtml) {
  const urls = [];
  for (const m of text.matchAll(/url\(\s*([^)]*)\)/gi)) urls.push(m[1]);
  for (const m of text.matchAll(/@import\s+["']([^"']+)["']/gi)) urls.push(m[1]);
  if (isHtml) {
    for (const m of text.matchAll(/\s(?:src|href|srcset|poster|data)\s*=\s*["']([^"']*)["']/gi)) {
      urls.push(...m[1].split(',').map((s) => s.trim().split(/\s+/)[0]));
    }
  }
  return urls.filter((u) => u !== undefined).map((u) => u.trim().replace(/^['"]|['"]$/g, ''));
}

/** Parses #rgb, #rrggbb, rgb() and rgba(). Returns [r, g, b] in 0-255, or null. */
export function parseColor(value) {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3})$/);
  if (m) return m[1].split('').map((c) => parseInt(c + c, 16));
  m = v.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return [m[1], m[2], m[3]].map(Number);
  if (v === 'white') return [255, 255, 255];
  if (v === 'black') return [0, 0, 0];
  return null;
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * @param {Record<string, string|undefined>} files  file name -> contents (undefined = missing)
 * @returns {{errors: string[], warnings: string[], contrast: number|null}}
 */
export function validateTemplate(files) {
  const errors = [];
  const warnings = [];

  for (const f of FILES) {
    if (typeof files[f] !== 'string') errors.push(`${f}: missing (rule: required-file)`);
  }

  const tokens = files['tokens.css'] ?? '';
  const components = files['components.css'] ?? '';
  const shell = files['shell.html'] ?? '';

  // --- template.json ---
  let meta = null;
  if (typeof files['template.json'] === 'string') {
    try {
      meta = JSON.parse(files['template.json']);
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
        errors.push('template.json: must be a JSON object (rule: template-json)');
        meta = null;
      }
    } catch (err) {
      errors.push(`template.json: not valid JSON, ${err.message} (rule: template-json)`);
    }
  }

  // --- tokens ---
  const props = customProperties(tokens);
  if (typeof files['tokens.css'] === 'string') {
    for (const t of REQUIRED_TOKENS) {
      if (!props[t]) errors.push(`tokens.css: required token --cm-${t} is not defined (rule: required-token)`);
    }
  }

  // --- page chrome ---
  if (typeof files['shell.html'] === 'string') {
    for (const tag of CHROME) {
      if (new RegExp(`<${tag}[\\s>/]`, 'i').test(shell)) {
        errors.push(`shell.html: page chrome <${tag}> is not allowed; the shell is a bare content container (rule: no-chrome)`);
      }
    }
    // One bare container holding the placeholder, and nothing else: no other element, attribute,
    // comment or script, so nothing in the shell can load, run or pose as chrome.
    if (!SHELL.test(shell)) {
      errors.push('shell.html: must be exactly one <div>, <article>, <section> or <main> with only a class attribute containing "cm-content", holding only <!-- cm:blocks --> (rule: shell-container)');
    }
  }
  const chromeSel = new RegExp(`(^|[\\s>+~,(;{}])(${CHROME.join('|')})(?![\\w-])`, 'i');
  for (const [name, css] of [['tokens.css', tokens], ['components.css', components]]) {
    for (const sel of selectors(css)) {
      const m = sel.match(chromeSel);
      if (m) errors.push(`${name}: rule "${sel}" styles page chrome <${m[2]}> (rule: no-chrome)`);
    }
  }

  // --- markup and escapes: CSS is inlined into a <style> element, so it must hold neither ---
  for (const [name, css] of [['tokens.css', tokens], ['components.css', components]]) {
    if (css.includes('<')) errors.push(`${name}: contains "<"; CSS may not carry markup (rule: no-markup)`);
    if (css.includes('\\')) errors.push(`${name}: contains a CSS escape ("\\"); write characters literally (rule: no-css-escape)`);
  }

  // --- network ---
  const sources = [
    ['tokens.css', tokens, false],
    ['components.css', components, false],
    ['shell.html', shell, true],
  ];
  for (const [name, text, isHtml] of sources) {
    const seen = new Set();
    for (const u of [...urlsIn(text, isHtml), ...absoluteUrls(text)]) {
      if (!seen.has(u) && !isAllowedUrl(u)) {
        seen.add(u);
        errors.push(`${name}: "${u}" is outside the template folder and not an allowed font host (rule: no-remote-url)`);
      }
    }
  }
  for (const [i, font] of (Array.isArray(meta?.fonts) ? meta.fonts : []).entries()) {
    if (font && font.href !== undefined && !isAllowedFontHref(font.href)) {
      errors.push(`template.json: fonts[${i}].href "${font.href}" is not an allowed font host (rule: no-remote-url)`);
    }
  }

  // --- warnings ---
  const allSelectors = selectors(components).join(' ');
  for (const cls of CONTRACT) {
    if (!new RegExp(`\\.${cls}(?![\\w-])`).test(allSelectors)) {
      warnings.push(`components.css: no rule for .${cls}; that component falls back to neutral values (rule: contract-coverage)`);
    }
  }

  let ratio = null;
  const fg = parseColor(props.text);
  const bg = parseColor(props.background);
  if (props.text && props.background) {
    if (fg && bg) {
      ratio = Math.round(contrast(fg, bg) * 100) / 100;
      if (ratio < 4.5) {
        warnings.push(`tokens.css: body text ${props.text} on ${props.background} measures ${ratio.toFixed(2)}:1, under 4.5:1 (rule: contrast)`);
      }
    } else {
      warnings.push(`tokens.css: could not measure contrast of ${props.text} on ${props.background}; use hex or rgb() (rule: contrast)`);
    }
  }

  return { errors, warnings, contrast: ratio };
}

export function readTemplate(dir) {
  const files = {};
  for (const f of FILES) {
    const p = join(dir, f);
    files[f] = existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }
  return files;
}

export function report(label, { errors, warnings, contrast: ratio }) {
  for (const e of errors) console.error(`ERROR ${e}`);
  for (const w of warnings) console.error(`WARN  ${w}`);
  if (ratio !== null) console.log(`INFO  body text contrast ${ratio.toFixed(2)}:1`);
  if (errors.length) {
    console.error(`\n${label}: ${errors.length} error(s), ${warnings.length} warning(s).`);
    return 1;
  }
  console.log(`OK    ${label} is valid${warnings.length ? ` (${warnings.length} warning(s))` : ''}.`);
  return 0;
}

// --- self-test -----------------------------------------------------------------

export function validTemplateFiles() {
  return {
    'tokens.css': `:root {
  --cm-text: #767676; --cm-background: #ffffff; --cm-link: #0b6e4f;
  --cm-accent: #0b6e4f; --cm-rule: #dddddd;
  --cm-font-body: Georgia, serif; --cm-font-heading: "Inter", system-ui, sans-serif;
  --cm-size-body: 1.125rem; --cm-size-h1: 2.5rem; --cm-size-h2: 1.75rem; --cm-size-h3: 1.375rem;
  --cm-line-height: 1.6; --cm-content-width: 42rem; --cm-block-space: 1.5rem;
}
`,
    'components.css': `${CONTRACT.map((c) => `.${c} { margin: 0; }`).join('\n')}
.cm-image img { max-width: 100%; background: url("media/placeholder.png"); }
`,
    'shell.html': '<div class="cm-content">\n<!-- cm:blocks -->\n</div>\n',
    'template.json': JSON.stringify({
      version: 1,
      fonts: [{ family: 'Inter', source: 'google', href: 'https://fonts.googleapis.com/css2?family=Inter&display=swap', fallback: 'system-ui, sans-serif' }],
    }),
  };
}

function selfTest() {
  const failures = [];
  const check = (label, files, expectError, expectWarning) => {
    const { errors, warnings } = validateTemplate(files);
    if (expectError === null && errors.length) {
      failures.push(`${label}: expected valid, got: ${errors.join(' | ')}`);
    } else if (expectError && !errors.some((e) => e.includes(expectError))) {
      failures.push(`${label}: expected an error containing "${expectError}", got: ${errors.join(' | ') || 'none'}`);
    }
    if (expectWarning === null && warnings.length) {
      failures.push(`${label}: expected no warnings, got: ${warnings.join(' | ')}`);
    } else if (expectWarning && !warnings.some((w) => w.includes(expectWarning))) {
      failures.push(`${label}: expected a warning containing "${expectWarning}", got: ${warnings.join(' | ') || 'none'}`);
    }
    return { errors, warnings };
  };
  const clone = () => validTemplateFiles();

  // 1. valid, and the measured case: #767676 on #ffffff is 4.54:1 and passes.
  check('valid template', clone(), null, null);
  const measured = validateTemplate(clone()).contrast;
  if (measured !== 4.54) failures.push(`contrast #767676 on #ffffff: expected 4.54, got ${measured}`);

  let f = clone(); delete f['components.css'];
  check('missing file', f, 'components.css: missing');

  f = clone(); f['tokens.css'] = f['tokens.css'].replace('--cm-link: #0b6e4f;', '');
  check('missing token', f, 'tokens.css: required token --cm-link');

  f = clone(); f['shell.html'] = '<nav>Home</nav><div class="cm-content"><!-- cm:blocks --></div>';
  check('chrome in shell', f, 'shell.html: page chrome <nav>');

  f = clone(); f['components.css'] += '\nbody > footer a { color: red; }\n';
  check('chrome rule in components.css', f, 'components.css: rule "body > footer a" styles page chrome <footer>');

  f = clone(); f['components.css'] += '\n.cm-quote { background: url(https://example.com/bg.png); }\n';
  check('remote image in components.css', f, 'components.css: "https://example.com/bg.png" is outside');

  f = clone(); f['shell.html'] = '<div class="cm-content"><img src="//cdn.example.com/logo.png"><!-- cm:blocks --></div>';
  check('remote src in shell', f, 'shell.html: "//cdn.example.com/logo.png" is outside');

  f = clone(); f['components.css'] += '\n.cm-code { background: url("../../secrets/x.png"); }\n';
  check('path escaping the folder', f, 'components.css: "../../secrets/x.png" is outside');

  f = clone(); f['template.json'] = '{ "version": 1,';
  check('broken template.json', f, 'template.json: not valid JSON');

  f = clone(); f['shell.html'] = '<div class="cm-content"></div>';
  check('shell without placeholder', f, 'shell-container');

  // Allowed font hosts pass; a non-font CDN does not.
  f = clone(); f['tokens.css'] = `@import url("https://fonts.googleapis.com/css2?family=Lora");\n@font-face { font-family: X; src: url(https://cdn.jsdelivr.net/npm/x/x.woff2); }\n${f['tokens.css']}`;
  check('allowed font hosts', f, null, null);
  f = clone(); f['tokens.css'] += '\n@font-face { font-family: Y; src: url(https://cdn.jsdelivr.net/gh/x/y.woff2); }\n';
  check('jsdelivr outside /npm/', f, 'is outside the template folder');

  // Smuggled markup, CSS escapes, unwrapped URLs and non-font font links are rejected.
  f = clone(); f['tokens.css'] = f['tokens.css'].replace('#0b6e4f;', '#0b6e4f; } </style><script>alert(1)</script><style> :root {');
  check('markup in tokens.css', f, 'tokens.css: contains "<"');
  f = clone(); f['components.css'] += '\n.cm-quote { background: \\75 rl(https://evil.example/x.png); }\n';
  check('css escape', f, 'components.css: contains a CSS escape');
  f = clone(); f['components.css'] += '\n.cm-quote { background-image: image-set("https://evil.example/x.png" 1x); }\n';
  check('image-set without url()', f, 'components.css: "https://evil.example/x.png" is outside');
  f = clone(); f['components.css'] += '\n.cm-quote { background-image: image-set("https:evil.example/x.png" 1x); }\n';
  check('scheme without slashes', f, 'components.css: "https:evil.example/x.png" is outside');
  f = clone(); f['components.css'] += '\n.cm-quote::before { content: \'x "data:\'; background-image: image-set(\'https:evil.example/y.png\' 1x); } .cm-list::before { content: "z"; }\n';
  check('mis-paired data: quote', f, 'components.css: "https:evil.example/y.png" is outside');
  f = clone(); f['components.css'] += "\n.cm-quote { /* ' */ background-image: image-set('https:evil.example/z.png' 1x); /* ' */ }\n";
  check('quote inside a comment', f, 'components.css: "https:evil.example/z.png" is outside');
  f = clone(); f['components.css'] += "\n.cm-quote { background: url(a/*); background-image: image-set('https:evil.example/u.png' 1x); /* */ }\n";
  check('comment opener inside url()', f, 'components.css: "https:evil.example/u.png" is outside');
  f = clone(); f['components.css'] += "\n.cm-quote { --x: foourl(a 'x) \"y'; background-image: image-set(\"https:evil.example/t.png\" 1x); }\n";
  check('url only as a whole identifier', f, 'components.css: "https:evil.example/t.png" is outside');
  f = clone(); f['components.css'] += "\n.cm-quote { --x: 'a\r; background-image: image-set('https:evil.example/r.png' 1x); --y: 'b'; }\n";
  check('carriage return ends a string', f, 'components.css: "https:evil.example/r.png" is outside');
  f = clone(); f['tokens.css'] += '\n@font-face { font-family: Z; src: url(data:font/woff2;base64,AAAA//8AAA==); }\n';
  check('data: font with // in base64 is fine', f, null, null);
  f = clone(); f['template.json'] = JSON.stringify({ version: 1, fonts: [{ family: 'X', href: 'data:text/css,fonts.googleapis.com{}' }] });
  check('data: font link', f, 'template.json: fonts[0].href');
  f = clone(); f['template.json'] = JSON.stringify({ version: 1, fonts: [{ family: 'X', href: 'http://fonts.googleapis.com/css2?family=X' }] });
  check('http font link', f, 'template.json: fonts[0].href');

  // The shell is one bare container: no other element, attribute, comment or script.
  const shellCase = (label, shell) => { f = clone(); f['shell.html'] = shell; check(label, f, 'shell.html'); };
  shellCase('unquoted remote src', '<div class="cm-content"><img src=https://evil.example/x.png><!-- cm:blocks --></div>');
  shellCase('entity-encoded src', '<div class="cm-content"><img src="&#104;ttps://evil.example/x.png"><!-- cm:blocks --></div>');
  shellCase('form action', '<form action="https://evil.example"><div class="cm-content"><!-- cm:blocks --></div></form>');
  shellCase('script', '<div class="cm-content"><!-- cm:blocks --></div><script>fetch("//evil.example")</script>');
  shellCase('trailing nav', '<div class="cm-content"><!-- cm:blocks --></div><nav');
  shellCase('container only in a comment', '<!-- class="cm-content" --><!-- cm:blocks -->');
  shellCase('role=navigation', '<div class="cm-content" role="navigation"><!-- cm:blocks --></div>');
  f = clone(); f['shell.html'] = '<article class="post cm-content">\n  <!-- cm:blocks -->\n</article>\n';
  check('article container with extra class', f, null, null);
  f = clone(); f['components.css'] += '\n.cm-content{color:red;header{color:blue}}\n';
  check('nested chrome rule', f, 'styles page chrome <header>');

  // Warnings: low contrast and an uncovered contract class.
  f = clone(); f['tokens.css'] = f['tokens.css'].replace('#767676', '#777777');
  check('low contrast warns, does not reject', f, null, 'measures 4.48:1, under 4.5:1');
  f = clone(); f['components.css'] = f['components.css'].replace('.cm-gallery { margin: 0; }', '');
  check('uncovered class warns', f, null, 'no rule for .cm-gallery');

  // The bundled sample page marks up every contract class.
  const here = dirname(fileURLToPath(import.meta.url));
  const sample = readFileSync(join(here, '..', 'assets', 'sample.html'), 'utf8');
  for (const cls of CONTRACT) {
    if (!new RegExp(`class\\s*=\\s*["'][^"']*\\b${cls}\\b`).test(sample)) {
      failures.push(`assets/sample.html: no element with class "${cls}"`);
    }
  }

  if (failures.length) {
    for (const x of failures) console.error(`FAIL  ${x}`);
    console.error(`\n${failures.length} self-test failure(s).`);
    return 1;
  }
  console.log('OK    self-test passed (36 cases, plus the sample contract check).');
  return 0;
}

// --- entry point ---------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (arg === '--self-test') process.exit(selfTest());
  if (arg?.startsWith('--')) {
    console.error('ERROR Usage: node validate-template.mjs [path/to/cms-template] | --self-test');
    process.exit(1);
  }
  const dir = arg ?? 'cms-template';
  if (!existsSync(dir)) {
    console.error(`ERROR No template at ${dir}. Run the building-site-templates skill to create one.`);
    process.exit(1);
  }
  process.exit(report(dir, validateTemplate(readTemplate(dir))));
}
