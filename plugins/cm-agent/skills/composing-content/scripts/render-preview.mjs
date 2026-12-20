#!/usr/bin/env node
// Renders content.json as one self-contained HTML preview page: every block in
// order with its ID badge, an insertion point between blocks, and the blocks
// that just changed marked. No dependencies.
//
// Usage:
//   node render-preview.mjs <content.json> [-o preview.html]
//        [--highlight <id>[,<id>…]] [--diff <previous.json>]
//        [--template <cms-template dir>] [--no-overlay] [--components <dir>]
//   node render-preview.mjs --self-test
//
// --template renders the post in the site's content-area styles (a folder made by
// the building-site-templates skill). --no-overlay drops the ID badges, insertion
// points and change marks, so the page reads as a visitor will see it.
// The page loads nothing from the network, except web fonts a template names on
// an allowed font host and an image given as a link that has no preview copy. An image with a low-res copy in a `preview/` folder beside
// it (media/photo.jpg -> media/preview/photo.jpg) is shown from that copy; a remote
// image uses media/preview/<its file name> beside content.json when that exists.
// Without -o the page goes to stdout. Exit 1 = the document could not be rendered.

import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  flagValue, escapeHtml, isRemote, loadComponents, loadDoc, renderTemplate, templateData,
} from './content-model.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, '..', 'assets', 'preview.html');
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};
// 1x1 transparent GIF, shown when a local file is missing so the page still renders.
const MISSING = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const dataUrl = (path) => `data:${MIME[extname(path).toLowerCase()]};base64,${readFileSync(path).toString('base64')}`;

/** The low-res preview copy of a file, if one was saved: <dir>/preview/<same name>, any image type. */
function previewCopy(dir, name) {
  const stem = basename(name, extname(name));
  return ['.webp', '.jpg', '.jpeg', '.png'].map((ext) => join(dir, 'preview', stem + ext)).find((p) => existsSync(p));
}

/**
 * Local files become data: URLs so the page is one file. A saved preview copy is
 * used in place of the full-size file. Remote URLs with no copy pass through.
 */
export function inlineMedia(baseDir) {
  return (value) => {
    if (isRemote(value)) {
      if (!/^https?:\/\//i.test(value)) return MISSING;
      let name = '';
      try { name = decodeURIComponent(basename(new URL(value).pathname)); } catch { /* not a URL we can name a copy for */ }
      const copy = name && previewCopy(join(baseDir, 'media'), name);
      return copy ? dataUrl(copy) : value;
    }
    const path = resolve(baseDir, value);
    if (!MIME[extname(path).toLowerCase()]) return MISSING;
    // A path that leaves the content folder (a published "../../assets/x.jpg") is never read:
    // only a preview copy saved under the folder's own media/ can stand in for it.
    const inside = relative(resolve(baseDir), path);
    if (inside.startsWith('..') || isAbsolute(inside)) {
      const saved = previewCopy(join(baseDir, 'media'), path);
      return saved ? dataUrl(saved) : MISSING;
    }
    const copy = previewCopy(dirname(path), path);
    if (copy) return dataUrl(copy);
    return existsSync(path) ? dataUrl(path) : MISSING;
  };
}

// --- site template ---------------------------------------------------------------

const DEFAULT_SHELL = '<div class="cm-content">\n<!-- cm:blocks -->\n</div>';
const SHELL_RE = /^<(div|article|section|main) class="[^"<>]*\bcm-content\b[^"<>]*">\s*<!-- cm:blocks -->\s*<\/\1>$/;
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'unpkg.com'];

/** HTTPS on a host a Claude artifact may load fonts from. */
export function isFontUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (FONT_HOSTS.includes(u.hostname) || (u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/npm/')));
  } catch {
    return false;
  }
}

/**
 * Every place a stylesheet can name a URL, read the way a browser reads CSS: comments are skipped,
 * and a string ends at its quote or at a line break. `must` is true where the value is certainly a
 * URL: inside url(), after @import, or inside image-set(). Assumes no backslash escapes.
 * @returns {{url: string, must: boolean}[]}
 */
export function cssUrls(css) {
  const found = [];
  let statement = '';
  for (let i = 0; i < css.length;) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < css.length && css[end] !== c && css[end] !== '\n') end++;
      found.push({ url: css.slice(i + 1, end), must: /@import|image-set\s*\(|url\(\s*$/i.test(statement) });
      i = end + 1;
    } else if (/^url\(/i.test(css.slice(i, i + 4))) {
      let at = i + 4;
      while (/\s/.test(css[at] ?? '')) at++;
      if (css[at] === '"' || css[at] === "'") { statement += 'url('; i = at; continue; }
      const end = css.indexOf(')', at);
      found.push({ url: css.slice(at, end < 0 ? css.length : end), must: true });
      i = end < 0 ? css.length : end + 1;
    } else {
      statement = c === ';' || c === '{' || c === '}' ? '' : statement + c;
      i++;
    }
  }
  return found;
}

/**
 * Turns a cms-template's files into what the page needs. The full check is
 * building-site-templates' validate-template.mjs; this refuses what would break
 * out of the page or load from anywhere but a font host.
 * @param {Record<string, string>} files tokens.css, components.css, shell.html, template.json
 * @returns {{head: string, shell: string}}
 */
export function useTemplate(files) {
  for (const name of ['tokens.css', 'components.css', 'shell.html']) {
    if (typeof files[name] !== 'string') throw new Error(`The template has no ${name}.`);
  }
  const shell = files['shell.html'].trim();
  if (!SHELL_RE.test(shell)) throw new Error('The template\'s shell.html must be one bare .cm-content container holding only <!-- cm:blocks -->.');
  // CSS treats CR and CRLF as a line break, so they are normalised before anything is scanned or written out.
  const css = `${files['tokens.css'].trim()}\n${files['components.css'].trim()}`.replace(/\r\n?/g, '\n');
  // Other control characters are dropped or read as line breaks by browsers, which would desync the scan below.
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(css)) throw new Error('The template\'s CSS contains a control character. Remove it and run validate-template.mjs.');
  // Backslash escapes and "<" are refused outright, so the scan below never has to decode anything.
  if (/[<\\]/.test(css)) throw new Error('The template\'s CSS contains "<" or a backslash. Run validate-template.mjs on it.');
  for (const { url, must } of cssUrls(css)) {
    // Browsers drop tabs and newlines inside a URL and read "http:host" as "http://host", so whitespace goes first.
    const text = url.replace(/\s/g, '');
    const scheme = /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('//');
    // A string that is not in a URL position ("Note: read this") only counts when it starts like something fetchable.
    if (!scheme || (!must && !/^(?:\/\/|(?:https?|ftp|file|blob|data):)/i.test(text))) continue;
    if (!/^data:(?:font|image)\//i.test(text) && !isFontUrl(text)) {
      throw new Error(`The template's CSS points at ${text}, which is not an allowed font host.`);
    }
  }
  let fonts = [];
  try { fonts = JSON.parse(files['template.json'] || '{}').fonts || []; } catch { throw new Error('The template\'s template.json is not JSON.'); }
  const hrefs = [...new Set((Array.isArray(fonts) ? fonts : []).map((f) => f?.href).filter(isFontUrl))];
  const links = hrefs.map((h) => `<link rel="stylesheet" href="${escapeHtml(h)}">\n`).join('');
  // The page's own chrome follows the site's colours, so badges and notes stay readable on any background.
  const chrome = ':root{--bg:var(--cm-background);--fg:var(--cm-text);--muted:var(--cm-muted,var(--cm-text));--line:var(--cm-rule);' +
    '--link:var(--cm-link);--hl:color-mix(in srgb,var(--cm-accent) 14%,var(--cm-background))}';
  return { head: `${links}<style>\n${css}\n${chrome}\n</style>`, shell };
}

/** Reads a cms-template/ folder. */
export function readTemplate(dir) {
  const files = {};
  for (const name of ['tokens.css', 'components.css', 'shell.html', 'template.json']) {
    const path = join(dir, name);
    if (existsSync(path)) files[name] = readFileSync(path, 'utf8');
  }
  return useTemplate(files);
}

/** Longest run of IDs that keeps its order in both lists; anything outside it moved. */
function stableIds(before, after) {
  const rows = before.length + 1;
  const cols = after.length + 1;
  const len = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      len[i][j] = before[i] === after[j] ? 1 + len[i + 1][j + 1] : Math.max(len[i + 1][j], len[i][j + 1]);
    }
  }
  const stable = new Set();
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (before[i] === after[j]) { stable.add(before[i]); i++; j++; } else if (len[i + 1][j] >= len[i][j + 1]) i++; else j++;
  }
  return stable;
}

/**
 * @returns {{changed: Map<string, string>, removed: string[]}} changed maps an ID to why: added, edited or moved.
 */
export function diffDocs(previous, current) {
  const before = new Map(previous.blocks.map((b) => [b.id, b]));
  const now = new Set(current.blocks.map((b) => b.id));
  const shared = (doc, other) => doc.blocks.map((b) => b.id).filter((id) => other.has(id));
  const stable = stableIds(shared(previous, now), shared(current, before));
  const changed = new Map();
  for (const block of current.blocks) {
    const old = before.get(block.id);
    if (!old) changed.set(block.id, 'added');
    else if (old.type !== block.type || JSON.stringify(old.fields) !== JSON.stringify(block.fields)) changed.set(block.id, 'edited');
    else if (!stable.has(block.id)) changed.set(block.id, 'moved');
  }
  return { changed, removed: previous.blocks.map((b) => b.id).filter((id) => !now.has(id)) };
}

/**
 * @param {{components?: object, baseDir?: string, highlight?: string[], previous?: object,
 *   template?: {head: string, shell: string}, overlay?: boolean}} [opts] overlay defaults to true
 * @returns {string} the whole HTML page
 */
export function renderPreview(doc, opts = {}) {
  const components = opts.components || loadComponents();
  const media = inlineMedia(opts.baseDir || process.cwd());
  const overlay = opts.overlay !== false;
  const diff = overlay && opts.previous ? diffDocs(opts.previous, doc) : { changed: new Map(), removed: [] };
  for (const id of (overlay && opts.highlight) || []) if (!diff.changed.has(id)) diff.changed.set(id, 'changed');

  const parts = [];
  doc.blocks.forEach((block, i) => {
    const component = components.byName[block.type];
    const why = diff.changed.get(block.id);
    const body = component
      ? renderTemplate(component.templates.preview || '', templateData(block, component, { links: 'strip', media }), 'html')
      : `<p class="ph">Unknown component "${escapeHtml(block.type)}"</p>`;
    const label = component ? component.label : block.type;
    const id = escapeHtml(block.id);
    if (!overlay) { parts.push(body); return; }
    parts.push(
      `<section class="block${why ? ' changed' : ''}" id="${id}" tabindex="0" aria-label="Block ${id}, ${escapeHtml(label)}${why ? `, ${why} just now` : ''}">` +
      `<span class="id">${id}</span><span class="kind">${escapeHtml(label)}</span>\n${body}\n` +
      `${why ? `<span class="chg">${why[0].toUpperCase()}${why.slice(1)} just now</span>` : ''}</section>`,
    );
    parts.push(`<div class="slot">insert point ${i + 1}</div>`);
  });
  if (!doc.blocks.length) parts.push('<p class="empty">No blocks yet. Say what the post should start with.</p>');

  const notes = [];
  if (diff.changed.size) notes.push(`Changed: ${[...diff.changed.keys()].join(', ')}.`);
  if (diff.removed.length) notes.push(`Removed: ${diff.removed.join(', ')}.`);
  const title = doc.title || 'Untitled post';
  const inner = `<h1 class="post-title cm-heading">${escapeHtml(title)}</h1>\n${parts.join('\n')}`;
  return renderTemplate(readFileSync(PAGE, 'utf8'), {
    title, overlay, summary: notes.join(' '), template: Boolean(opts.template), head: opts.template?.head || '',
    content: (opts.template?.shell || DEFAULT_SHELL).replace('<!-- cm:blocks -->', () => inner),
  }, 'html');
}

/** Every src and href that would load from the network. Empty for a self-contained page. */
export const networkRefs = (html) => [...html.matchAll(/\s(?:src|href)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]+)/gi)].map((m) => m[1]);

// --- self-test -----------------------------------------------------------------

function selfTest() {
  const components = {
    byName: {
      paragraph: { name: 'paragraph', label: 'Paragraph', fields: [{ name: 'text', type: 'inline', required: true }], templates: { preview: '<p>{{{text}}}</p>' } },
      image: { name: 'image', label: 'Image', fields: [{ name: 'src', type: 'media' }, { name: 'alt', type: 'string' }], templates: { preview: '<img src="{{src}}" alt="{{alt}}">' } },
      embed: { name: 'embed', label: 'Embed', fields: [{ name: 'url', type: 'url', hosts: { 'instagram.com': 'instagram' } }], templates: { preview: '<div class="ph"><strong>Embed ({{urlProvider}})</strong><span class="url">{{url}}</span></div>' } },
    },
  };
  const block = (id, text) => ({ id, type: 'paragraph', fields: { text } });
  const doc = {
    version: 1, title: 'A & B', target: null, meta: {}, nextId: 7,
    blocks: [
      block('b4', 'Four'), block('b1', 'One <a href="https://example.com/x">link</a>'), block('b2', 'Two, reworded'),
      { id: 'b5', type: 'image', fields: { src: 'missing.jpg', alt: 'A "quoted" alt' } },
      { id: 'b6', type: 'embed', fields: { url: 'https://www.instagram.com/p/abc/' } },
    ],
  };
  const previous = { ...doc, blocks: [block('b1', 'One <a href="https://example.com/x">link</a>'), block('b2', 'Two'), block('b3', 'Three'), block('b4', 'Four'), doc.blocks[3]] };
  const failures = [];
  let cases = 0;
  const check = (name, ok, detail = '') => { cases += 1; if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`); };

  const plain = renderPreview(doc, { components });
  check('every ID has a badge, in order', doc.blocks.every((b) => plain.includes(`<span class="id">${b.id}</span>`)) &&
    plain.indexOf('id="b4"') < plain.indexOf('id="b1"') && plain.indexOf('id="b1"') < plain.indexOf('id="b2"'));
  check('an insertion point follows each block', (plain.match(/class="slot"/g) || []).length === 5 && plain.includes('insert point 5'));
  check('the title is escaped', plain.includes('<title>Preview: A &amp; B</title>') && plain.includes('<h1 class="post-title cm-heading">A &amp; B</h1>'));
  check('nothing loads from the network', networkRefs(plain).length === 0, networkRefs(plain).join(', '));
  check('inline links lose their href', plain.includes('<u class="link">link</u>') && !plain.includes('href="https://example.com/x"'));
  check('embeds are placeholder cards showing the link as text', plain.includes('<strong>Embed (instagram)</strong><span class="url">https://www.instagram.com/p/abc/</span>'));
  check('a missing local file still renders', plain.includes(`<img src="${MISSING}" alt="A &quot;quoted&quot; alt">`));
  check('no block is marked without --diff or --highlight', !plain.includes('class="block changed"') && !plain.includes('class="summary"'));
  check('the page has light and dark colours and a focus style', plain.includes('prefers-color-scheme:dark') && plain.includes(':focus-visible'));

  const d = diffDocs(previous, doc);
  check('diff finds exactly the edited, moved and added blocks', JSON.stringify([...d.changed]) === '[["b4","moved"],["b2","edited"],["b6","added"]]', JSON.stringify([...d.changed]));
  check('diff lists the removed block', d.removed.join() === 'b3', d.removed.join());
  check('diff of a document with itself is empty', diffDocs(doc, doc).changed.size === 0 && diffDocs(doc, doc).removed.length === 0);

  const marked = renderPreview(doc, { components, previous });
  const markedIds = [...marked.matchAll(/class="block changed" id="(b\d+)"/g)].map((m) => m[1]).join();
  check('--diff marks exactly those blocks', markedIds === 'b4,b2,b6', markedIds);
  check('--diff says what changed', marked.includes('Changed: b4, b2, b6. Removed: b3.') && marked.includes('<span class="chg">Moved just now</span>'));

  const lit = renderPreview(doc, { components, highlight: ['b1'] });
  const litIds = [...lit.matchAll(/class="block changed" id="(b\d+)"/g)].map((m) => m[1]).join();
  check('--highlight marks the named block only', litIds === 'b1', litIds);

  const empty = renderPreview({ ...doc, blocks: [] }, { components });
  const hostile = renderPreview({ ...doc, blocks: [{ id: 'b1"><script>x</script>', type: 'image', fields: { src: 'javascript:alert(1)', alt: 'x' } }] }, { components });
  check('a hostile ID or media scheme cannot inject markup', !hostile.includes('<script>x') && !hostile.includes('javascript:'));
  check('an empty document says so', empty.includes('No blocks yet'));
  check('networkRefs catches a remote src', networkRefs('<img src="https://example.com/a.png"><script src=//cdn.example.com/x.js>').length === 2);

  check('without a template the neutral look and one container are used', plain.includes('The neutral look') && (plain.match(/class="cm-content"/g) || []).length === 1);
  const bare = renderPreview(doc, { components, previous, highlight: ['b1'], overlay: false });
  check('--no-overlay removes every badge, insertion point and mark', !/class="(id|slot|legend|summary|block[ "])/.test(bare) && !bare.includes('<body class="overlay">') && bare.includes('<p>Four</p>'));

  const files = {
    'tokens.css': ':root { --cm-text: #222222; --cm-background: #fdfbf7; --cm-link: #1d4ed8; --cm-accent: #e76f51; --cm-rule: #e0dcd3; --cm-content-width: 680px; }',
    'components.css': '.cm-content { max-width: var(--cm-content-width); }\n.cm-paragraph { margin: 0; }',
    'shell.html': '<article class="cm-content site-post">\n<!-- cm:blocks -->\n</article>\n',
    'template.json': JSON.stringify({ version: 1, fonts: [
      { family: 'Inter', source: 'google', href: 'https://fonts.googleapis.com/css2?family=Inter&display=swap' },
      { family: 'Bad', source: 'google', href: 'https://fonts.example.com/x.css' },
    ] }),
  };
  const styled = renderPreview(doc, { components, template: useTemplate(files) });
  check('--template inlines the tokens and component styles', styled.includes('--cm-background: #fdfbf7;') && styled.includes('.cm-paragraph { margin: 0; }') && !styled.includes('The neutral look'));
  check('--template wraps the blocks in its shell', styled.includes('<article class="cm-content site-post">\n<h1 class="post-title cm-heading">') && styled.indexOf('id="b6"') < styled.indexOf('</article>'));
  check('--template loads only its allowed font host', networkRefs(styled).join() === 'https://fonts.googleapis.com/css2?family=Inter&amp;display=swap', networkRefs(styled).join());
  const refused = (name, change, expected) => {
    let message = '';
    try { useTemplate({ ...files, ...change }); } catch (err) { message = err.message; }
    check(name, message.includes(expected), message);
  };
  refused('a template that loads from another host is refused', { 'components.css': '.cm-image { background: url(https://tracker.example.com/p.gif); }' }, 'not an allowed font host');
  refused('a template with a protocol-relative URL is refused', { 'tokens.css': '@import "//evil.example/x.css";' }, 'not an allowed font host');
  refused('a one-slash URL is refused', { 'components.css': '.a { background: url(http:evil.example/p.gif); }' }, 'not an allowed font host');
  refused('a URL split by a tab is refused', { 'components.css': '.a { background: url("ht\ttp:evil.example/p.gif"); }' }, 'not an allowed font host');
  refused('@import of another host is refused', { 'tokens.css': '@import "http:evil.example/a.css";' }, 'not an allowed font host');
  refused('image-set from another host is refused', { 'components.css': '.a { background: image-set("https:evil.example/p.png" 1x); }' }, 'not an allowed font host');
  refused('@import with a semicolon in its address is refused', { 'tokens.css': '@import "http:evil.example/a;b.css";' }, 'not an allowed font host');
  refused('image-set with a brace in its address is refused', { 'components.css': '.a { background: image-set("https:evil.example/a}b.png" 1x); }' }, 'not an allowed font host');
  check('ordinary strings in CSS pass', (() => { try { useTemplate({ ...files, 'components.css': '.a::before { content: "Note: read; this }"; font-family: "Source Sans 3"; }' }); return true; } catch { return false; } })());
  refused('a comment with an apostrophe cannot hide an address', { 'tokens.css': "/* don't */ @import \"http:evil.example/a.css\"; .a::after { content: 'x'; }" }, 'not an allowed font host');
  refused('a string cut short by a line break cannot hide an address', { 'components.css': '.a { content: "open\n; } @import "http:evil.example/a.css"; .b { content: "x"; }' }, 'not an allowed font host');
  refused('@import of any scheme is refused', { 'tokens.css': '@import "gopher:evil.example/a.css";' }, 'not an allowed font host');
  check('an address inside a comment is ignored', (() => { try { useTemplate({ ...files, 'components.css': '/* was url(http:old.example/x.png) and "http:old.example" */ .a { color: red; }' }); return true; } catch { return false; } })());
  refused('a control character in the CSS is refused', { 'components.css': '.a { background: url("\u0001http:evil.example/p.gif"); }' }, 'control character');
  refused('a form feed cannot end a string early', { 'components.css': '.a { content: "open\f; } @import "http:evil.example/a.css"; .b { content: "x"; }' }, 'control character');
  refused('a carriage return ends a string as a line break does', { 'components.css': '.a { content: "open\r; } @import "http:evil.example/a.css"; .b { content: "x"; }' }, 'not an allowed font host');
  check('Windows line endings are normalised, not refused', (() => { try { return !useTemplate({ ...files, 'components.css': '.a { color: red; }\r\n.b { color: blue; }\r\n' }).head.includes('\r'); } catch { return false; } })());
  refused('a data: stylesheet is refused', { 'components.css': '.a { background: url("data:text/css,x"); }' }, 'not an allowed font host');
  check('a relative url() and an inline image pass', (() => { try { useTemplate({ ...files, 'components.css': '.a { background: url(img/bg.png), url("data:image/png;base64,AAAA"); }' }); return true; } catch { return false; } })());
  refused('a template with markup in its CSS is refused', { 'components.css': '</style><script>x</script>' }, 'contains "<"');
  refused('a template with a CSS escape is refused', { 'components.css': '.a { background: u\\72l(x); }' }, 'backslash');
  refused('a shell with page chrome is refused', { 'shell.html': '<div class="cm-content"><nav></nav><!-- cm:blocks --></div>' }, 'one bare .cm-content container');
  refused('a template with a missing file is refused', { 'tokens.css': undefined }, 'has no tokens.css');
  const tmp = mkdtempSync(join(tmpdir(), 'cm-preview-'));
  try {
    mkdirSync(join(tmp, 'media', 'preview'), { recursive: true });
    writeFileSync(join(tmp, 'media', 'photo.jpg'), 'FULL');
    writeFileSync(join(tmp, 'media', 'preview', 'photo.webp'), 'SMALL');
    writeFileSync(join(tmp, 'media', 'plain.png'), 'ONLY');
    const media = inlineMedia(tmp);
    const small = `data:image/webp;base64,${Buffer.from('SMALL').toString('base64')}`;
    check('a local image is shown from its preview copy', media('media/photo.jpg') === small, media('media/photo.jpg'));
    check('a remote image is shown from its preview copy', media('https://cdn.example.com/img/photo.jpg?w=2000') === small);
    // The content folder for this case is tmp/media, so tmp/outside.png is outside it and still ours to delete.
    writeFileSync(join(tmp, 'outside.png'), 'SECRET');
    const inner = inlineMedia(join(tmp, 'media'));
    check('a file outside the content folder is never read', inner('../outside.png') === MISSING && inner(join(tmp, 'outside.png')) === MISSING && inner('plain.png') !== MISSING, inner('../outside.png'));
    check('a published path outside the folder still shows its preview copy', media('../../assets/blog/photo.jpg') === small);
    check('a local image with no copy is inlined whole', media('media/plain.png') === `data:image/png;base64,${Buffer.from('ONLY').toString('base64')}`);
    check('a remote image with no copy keeps its URL', media('https://cdn.example.com/img/other.jpg') === 'https://cdn.example.com/img/other.jpg');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  check('an embedded font and a font host pass', Boolean(useTemplate({ ...files, 'components.css': '@font-face { src: url(data:font/woff2;base64,AA//8A); }\n@import url(https://fonts.googleapis.com/css2?family=Inter);' })));

  if (failures.length) {
    for (const f of failures) console.error(`FAIL  ${f}`);
    console.error(`\n${failures.length} self-test failure(s).`);
    return 1;
  }
  console.log(`OK    self-test passed (${cases} cases).`);
  return 0;
}

// --- entry point ---------------------------------------------------------------

function main(argv) {
  if (argv[0] === '--self-test') return selfTest();
  const flag = (name) => flagValue(argv, name);
  const path = argv[0];
  if (!path || path.startsWith('-')) {
    console.error('Usage: render-preview.mjs <content.json> [-o preview.html] [--highlight <ids>] [--diff <previous.json>] [--template <dir>] [--no-overlay] [--components <dir>] | --self-test');
    return 1;
  }
  try {
    const html = renderPreview(loadDoc(path), {
      components: loadComponents(flag('--components')),
      baseDir: dirname(resolve(path)),
      highlight: flag('--highlight') ? flag('--highlight').split(',').map((s) => s.trim()).filter(Boolean) : [],
      previous: flag('--diff') ? loadDoc(flag('--diff')) : undefined,
      template: flag('--template') ? readTemplate(flag('--template')) : undefined,
      overlay: !argv.includes('--no-overlay'),
    });
    if (flag('-o')) {
      writeFileSync(flag('-o'), html);
      console.log(`OK    wrote ${flag('-o')}`);
    } else process.stdout.write(html);
    return 0;
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
