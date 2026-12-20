#!/usr/bin/env node
// The content.json model: edit operations, component loading and the template
// engine every other script in this skill imports. No dependencies — Node 18+.
//
// Usage:
//   node content-model.mjs new <content.json> [--title "..."] [--target wordpress|astro]
//   node content-model.mjs apply <content.json> '<op or [ops] as JSON>'
//   node content-model.mjs --self-test
//
// `apply` writes the file in place and prints the changed and removed IDs.
// Exit 0 = done. Exit 1 = the edit was refused; the file is untouched.

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const COMPONENTS_DIR = join(HERE, '..', 'assets', 'components');
export const TARGETS = ['wordpress', 'astro'];
export const ID_RE = /^b[1-9][0-9]*$/;
export const INSERT_WHERE = ['above', 'below', 'start', 'end', 'replace'];
export const MOVE_WHERE = ['above', 'below', 'start', 'end'];

// --- document and edits --------------------------------------------------------

export function createDoc({ title = '', target = null, meta = {} } = {}) {
  return { version: 1, title, target, meta, nextId: 1, blocks: [] };
}

export function loadDoc(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const indexOfBlock = (doc, id) => {
  const i = doc.blocks.findIndex((b) => b.id === id);
  if (i < 0) throw new Error(`there is no block "${id}"`);
  return i;
};

function place(doc, block, where, anchor) {
  if (where === 'start') doc.blocks.unshift(block);
  else if (where === 'end') doc.blocks.push(block);
  else doc.blocks.splice(indexOfBlock(doc, anchor) + (where === 'below' ? 1 : 0), 0, block);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function applyOne(doc, op, changed, removed) {
  if (!isObject(op)) throw new Error('an edit must be an object with an `op`');
  switch (op.op) {
    case 'insert': {
      if (typeof op.type !== 'string' || !op.type) throw new Error('`type` is required');
      if (!INSERT_WHERE.includes(op.where)) throw new Error(`\`where\` must be one of: ${INSERT_WHERE.join(', ')}`);
      if (op.fields !== undefined && !isObject(op.fields)) throw new Error('`fields` must be an object');
      const at = op.where === 'replace' ? indexOfBlock(doc, op.anchor) : -1;
      if (op.where === 'above' || op.where === 'below') indexOfBlock(doc, op.anchor);
      const block = { id: `b${doc.nextId}`, type: op.type, fields: { ...op.fields } };
      doc.nextId += 1;
      if (at >= 0) removed.push(doc.blocks.splice(at, 1, block)[0].id);
      else place(doc, block, op.where, op.anchor);
      changed.push(block.id);
      return;
    }
    case 'update': {
      const block = doc.blocks[indexOfBlock(doc, op.id)];
      if (!isObject(op.fields)) throw new Error('`fields` must be an object');
      for (const [key, value] of Object.entries(op.fields)) {
        if (value === null) delete block.fields[key];
        else block.fields[key] = value;
      }
      changed.push(block.id);
      return;
    }
    case 'move': {
      if (!MOVE_WHERE.includes(op.where)) throw new Error(`\`where\` must be one of: ${MOVE_WHERE.join(', ')}`);
      const from = indexOfBlock(doc, op.id);
      if (op.where === 'above' || op.where === 'below') {
        if (op.anchor === op.id) throw new Error('a block cannot move next to itself');
        indexOfBlock(doc, op.anchor);
      }
      const [block] = doc.blocks.splice(from, 1);
      place(doc, block, op.where, op.anchor);
      changed.push(block.id);
      return;
    }
    case 'remove': {
      removed.push(doc.blocks.splice(indexOfBlock(doc, op.id), 1)[0].id);
      return;
    }
    case 'retype': {
      const block = doc.blocks[indexOfBlock(doc, op.id)];
      if (typeof op.type !== 'string' || !op.type) throw new Error('`type` is required');
      if (op.fields !== undefined && !isObject(op.fields)) throw new Error('`fields` must be an object');
      block.type = op.type;
      block.fields = { ...op.fields };
      changed.push(block.id);
      return;
    }
    default:
      throw new Error(`unknown op "${op.op}". Use insert, update, move, remove or retype`);
  }
}

/**
 * Applies one edit or an array of edits, all or nothing. The input is not changed.
 * @returns {{doc: object, changed: string[], removed: string[]}}
 */
export function applyEdits(doc, ops) {
  const next = structuredClone(doc);
  if (!Number.isInteger(next.nextId)) {
    next.nextId = 1 + Math.max(0, ...next.blocks.map((b) => Number(String(b.id).slice(1)) || 0));
  }
  const changed = [];
  const removed = [];
  [].concat(ops).forEach((op, n) => {
    try {
      applyOne(next, op, changed, removed);
    } catch (err) {
      throw new Error(`Edit ${n + 1}${isObject(op) && op.op ? ` (${op.op})` : ''}: ${err.message}.`);
    }
  });
  const live = new Set(next.blocks.map((b) => b.id));
  return { doc: next, changed: [...new Set(changed)].filter((id) => live.has(id)), removed };
}

/** A frontmatter key that needs no quoting. */
export const META_KEY = /^[A-Za-z_][\w-]*$/;

/** The value after a command-line flag. A flag with no value is an error, not a silent default. */
export function flagValue(argv, name) {
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('-')) throw new Error(`${name} needs a value.`);
  return value;
}

// --- text helpers --------------------------------------------------------------

// Matches what the WordPress block serializer escapes, so saved markup compares equal.
export const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const escapeMdx = (s) =>
  String(s)
    .replace(/[\\`*_{}[\]<>]/g, '\\$&')
    .replace(/^(\s*)([#+-]|\d+(?=[.)]))/gm, (_, sp, mark) => `${sp}${/\d/.test(mark) ? mark + '\\' : '\\' + mark}`);

// JSON that is safe inside a WordPress block comment.
export const blockJson = (value) =>
  JSON.stringify(value)
    // Backslashes first, so the quote rule below can only ever match an escaped quote.
    .replace(/\\\\/g, '\\u005c')
    .replace(/--/g, '\\u002d\\u002d')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\\"/g, '\\u0022');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return Object.hasOwn(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : m;
  });

export const INLINE_TAGS = ['a', 'strong', 'em', 'code', 'br'];
const INLINE_TAG_RE = /<(\/?)(a|strong|em|code|br)(\s[^<>]*?)?\s*\/?>/gi;
const SAFE_HREF = /^(https?:|mailto:)/i;

/** Splits inline text into `{text}` and `{tag, close, href}` tokens. */
export function inlineTokens(source) {
  const tokens = [];
  let last = 0;
  for (const m of String(source).matchAll(INLINE_TAG_RE)) {
    if (m.index > last) tokens.push({ text: source.slice(last, m.index) });
    const href = /href\s*=\s*"([^"]*)"/i.exec(m[3] || '');
    tokens.push({ tag: m[2].toLowerCase(), close: m[1] === '/', href: href ? decodeEntities(href[1]) : null });
    last = m.index + m[0].length;
  }
  if (last < source.length) tokens.push({ text: String(source).slice(last) });
  return tokens;
}

/**
 * Normalises an inline field to safe HTML: only a, strong, em, code and br survive,
 * everything else is escaped. `links: 'strip'` drops hrefs (the preview loads nothing).
 */
export function sanitizeInline(source, links = 'keep') {
  return inlineTokens(source)
    .map((t) => {
      if (t.text !== undefined) return escapeHtml(decodeEntities(t.text));
      if (t.tag === 'br') return '<br>';
      if (t.tag !== 'a') return `<${t.close ? '/' : ''}${t.tag}>`;
      if (links === 'strip') return t.close ? '</u>' : '<u class="link">';
      if (t.close) return '</a>';
      return t.href && SAFE_HREF.test(t.href) ? `<a href="${escapeHtml(t.href)}">` : '<a>';
    })
    .join('');
}

/** A link target that cannot end its Markdown link or start an MDX expression. */
export const mdUrl = (url) =>
  String(url).replace(/[\s(){}<>`"\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

/** A run of backticks longer than any in `code`: the delimiter that can safely wrap it. */
export const backticks = (code, min = 1) =>
  '`'.repeat(Math.max(min, ...(String(code).match(/`+/g) || []).map((run) => run.length + 1)));

/** Inline HTML (as sanitizeInline returns it) to Markdown that is safe in MDX. */
export function inlineToMd(source) {
  let href = null;
  let code = null;
  return inlineTokens(source)
    .map((t) => {
      if (code !== null && !(t.tag === 'code' && t.close)) { code += t.text !== undefined ? decodeEntities(t.text) : ''; return ''; }
      if (t.text !== undefined) return escapeMdx(decodeEntities(t.text));
      if (t.tag === 'br') return '<br />';
      if (t.tag === 'strong') return '**';
      if (t.tag === 'em') return '*';
      if (t.tag === 'code') {
        if (!t.close) { code = ''; return ''; }
        if (code === null) return '';
        const mark = backticks(code);
        const pad = /^`|`$/.test(code) ? ' ' : '';
        const out = mark + pad + code.replace(/\n/g, ' ') + pad + mark;
        code = null;
        return out;
      }
      if (!t.close) { href = t.href; return '['; }
      const out = `](${mdUrl(href || '')})`;
      href = null;
      return out;
    })
    .join('');
}

export const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
  } catch {
    return null;
  }
};

export const isRemote = (value) => /^[a-z][a-z0-9+.-]*:/i.test(String(value));

// --- template engine -----------------------------------------------------------
// A small Mustache subset: {{x}} {{{x}}} {{#x}}…{{/x}} {{^x}}…{{/x}} {{json x}} {{md x}} {{link x}} {{fence x}} and {{.}}.

const TAG_RE = /\{\{\{\s*([\w.]+)\s*\}\}\}|\{\{\s*([#^/]?)\s*(?:(json|md|link|fence)\s+)?([\w.]+)\s*\}\}/g;

function parseTemplate(source) {
  // A section tag alone on its line leaves no blank line behind, as in Mustache.
  const text = source.replace(/^[ \t]*(\{\{\s*[#^/][^}]*\}\})[ \t]*\r?\n/gm, '$1');
  const root = { children: [] };
  const stack = [root];
  let last = 0;
  for (const m of text.matchAll(TAG_RE)) {
    const top = stack[stack.length - 1];
    if (m.index > last) top.children.push({ text: text.slice(last, m.index) });
    last = m.index + m[0].length;
    if (m[1]) top.children.push({ name: m[1], raw: true });
    else if (m[2] === '#' || m[2] === '^') {
      const node = { name: m[4], inverted: m[2] === '^', children: [] };
      top.children.push(node);
      stack.push(node);
    } else if (m[2] === '/') {
      if (stack.length === 1 || top.name !== m[4]) throw new Error(`Template closes {{/${m[4]}}} without opening it.`);
      stack.pop();
    } else top.children.push({ name: m[4], helper: m[3] || null });
  }
  if (stack.length > 1) throw new Error(`Template never closes {{#${stack[stack.length - 1].name}}}.`);
  if (last < text.length) root.children.push({ text: text.slice(last) });
  return root.children;
}

const lookup = (name, stack) => {
  if (name === '.') return stack[stack.length - 1];
  for (let i = stack.length - 1; i >= 0; i--) {
    if (isObject(stack[i]) && Object.hasOwn(stack[i], name)) return stack[i][name];
  }
  return undefined;
};

const isEmpty = (v) => v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && !v.length);

function renderNodes(nodes, stack, mode) {
  let out = '';
  for (const node of nodes) {
    if (node.text !== undefined) { out += node.text; continue; }
    const value = lookup(node.name, stack);
    if (node.children) {
      if (node.inverted) { if (isEmpty(value)) out += renderNodes(node.children, stack, mode); }
      else if (Array.isArray(value)) for (const item of value) out += renderNodes(node.children, [...stack, item], mode);
      else if (!isEmpty(value)) out += renderNodes(node.children, isObject(value) ? [...stack, value] : stack, mode);
      continue;
    }
    if (isEmpty(value) && value !== false) continue;
    if (node.helper === 'json') out += blockJson(value);
    else if (node.helper === 'md') out += inlineToMd(String(value));
    else if (node.helper === 'link') out += mdUrl(value ?? '');
    else if (node.helper === 'fence') out += backticks(value ?? '', 3);
    else if (node.raw) out += String(value);
    else out += mode === 'mdx' ? escapeMdx(value) : escapeHtml(value);
  }
  return out;
}

/** @param {'html'|'mdx'} mode how `{{x}}` is escaped */
export function renderTemplate(source, data, mode = 'html') {
  return renderNodes(parseTemplate(source), [data], mode);
}

// --- components ----------------------------------------------------------------

export const TEMPLATE_FILES = { preview: 'preview.html', wordpress: 'wordpress.html', astro: 'astro.mdx' };

// The raw block: what import.mjs uses for anything it does not recognise.
const HTML_COMPONENT = {
  name: 'html',
  label: 'Raw HTML',
  builtin: true,
  aliases: [],
  fields: [{ name: 'html', type: 'text', required: true }],
  templates: {
    preview: '<pre class="raw"><code>{{html}}</code></pre>',
    wordpress: '{{#isBlockMarkup}}{{{html}}}{{/isBlockMarkup}}{{^isBlockMarkup}}<!-- wp:html -->\n{{{html}}}\n<!-- /wp:html -->{{/isBlockMarkup}}',
    astro: '{{{html}}}',
  },
};

/**
 * Reads every component folder.
 * @returns {{byName: Record<string, object>, aliases: Record<string, string>}}
 */
export function loadComponents(dir = COMPONENTS_DIR) {
  const byName = { html: HTML_COMPONENT };
  const aliases = {};
  const names = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  for (const folder of names) {
    const manifestPath = join(dir, folder, 'component.json');
    if (!existsSync(manifestPath)) continue;
    const component = JSON.parse(readFileSync(manifestPath, 'utf8'));
    component.folder = folder;
    component.fields ??= [];
    component.templates = {};
    for (const [target, file] of Object.entries(TEMPLATE_FILES)) {
      const path = join(dir, folder, file);
      if (existsSync(path)) component.templates[target] = readFileSync(path, 'utf8').replace(/\s+$/, '');
    }
    const sitePath = join(dir, folder, 'astro.site.mdx');
    if (existsSync(sitePath)) component.templates.astroSite = readFileSync(sitePath, 'utf8').replace(/\s+$/, '');
    byName[component.name ?? folder] = component;
    for (const alias of [component.name, component.label, ...(component.aliases || [])]) {
      if (typeof alias === 'string') aliases[alias.toLowerCase()] = component.name;
    }
  }
  return { byName, aliases };
}

function shape(fields, values, opts) {
  const out = {};
  for (const f of fields) {
    const v = values[f.name] ?? f.default;
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'inline') out[f.name] = sanitizeInline(String(v), opts.links);
    else if (f.type === 'list') out[f.name] = [].concat(v).map((s) => sanitizeInline(String(s), opts.links));
    else if (f.type === 'items') out[f.name] = [].concat(v).map((item) => shape(f.fields || [], isObject(item) ? item : {}, opts));
    else if (f.type === 'media') out[f.name] = opts.media(v);
    else out[f.name] = v;
    if (f.type === 'enum') out[`${f.name}_${v}`] = true;
    if (f.type === 'url' && f.hosts) {
      const provider = f.hosts[hostOf(v)];
      if (provider) { out[`${f.name}Provider`] = provider; out[`${f.name}Provider_${provider}`] = true; }
    }
  }
  return out;
}

/**
 * The data a component template sees: fields with defaults filled in, inline text
 * made safe, `<enum>_<value>` flags, and `<url>Provider` from the manifest's hosts.
 * @param {{links?: 'keep'|'strip', media?: (value: string) => string}} [opts]
 */
export function templateData(block, component, opts = {}) {
  const data = shape(component.fields, block.fields || {}, { links: opts.links || 'keep', media: opts.media || ((v) => v) });
  if (component.name === 'html') data.isBlockMarkup = /^\s*<!--\s+wp:/.test(String(data.html || ''));
  return data;
}

// --- self-test -----------------------------------------------------------------

function selfTest() {
  const failures = [];
  let cases = 0;
  const check = (name, fn) => {
    cases += 1;
    try {
      const problem = fn();
      if (problem) failures.push(`${name}: ${problem}`);
    } catch (err) {
      failures.push(`${name}: threw ${err.message}`);
    }
  };
  const ids = (doc) => doc.blocks.map((b) => b.id).join(',');
  const expect = (got, want) => (got === want ? null : `expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  const throws = (fn, part) => {
    try { fn(); } catch (err) { return err.message.includes(part) ? null : `expected an error containing "${part}", got "${err.message}"`; }
    return 'expected an error';
  };
  const p = (text) => ({ op: 'insert', type: 'paragraph', fields: { text }, where: 'end' });
  const base = applyEdits(createDoc({ title: 'T' }), [p('one'), p('two'), p('three'), p('four')]).doc;

  check('insert at end assigns b1..b4', () => expect(ids(base), 'b1,b2,b3,b4'));
  check('insert above an anchor', () => expect(ids(applyEdits(base, { op: 'insert', type: 'image', where: 'above', anchor: 'b2' }).doc), 'b1,b5,b2,b3,b4'));
  check('insert below an anchor', () => expect(ids(applyEdits(base, { op: 'insert', type: 'image', where: 'below', anchor: 'b2' }).doc), 'b1,b2,b5,b3,b4'));
  check('insert at start', () => expect(ids(applyEdits(base, { op: 'insert', type: 'image', where: 'start' }).doc), 'b5,b1,b2,b3,b4'));
  check('insert replace takes a new ID', () => {
    const r = applyEdits(base, { op: 'insert', type: 'image', where: 'replace', anchor: 'b2' });
    return expect(`${ids(r.doc)}|${r.removed}|${r.changed}`, 'b1,b5,b3,b4|b2|b5');
  });
  check('update merges and null removes', () => {
    const d = applyEdits(base, [{ op: 'update', id: 'b1', fields: { text: 'uno', note: 'x' } }, { op: 'update', id: 'b1', fields: { note: null } }]).doc;
    return expect(JSON.stringify(d.blocks[0].fields), '{"text":"uno"}');
  });
  check('move keeps the ID', () => {
    const r = applyEdits(base, { op: 'move', id: 'b4', where: 'above', anchor: 'b1' });
    return expect(`${ids(r.doc)}|${r.doc.blocks[0].fields.text}|${r.changed}`, 'b4,b1,b2,b3|four|b4');
  });
  check('move to end', () => expect(ids(applyEdits(base, { op: 'move', id: 'b1', where: 'end' }).doc), 'b2,b3,b4,b1'));
  check('remove then insert never reuses the ID', () => {
    const d = applyEdits(base, [{ op: 'remove', id: 'b3' }, p('five')]).doc;
    return expect(`${ids(d)}|${d.nextId}`, 'b1,b2,b4,b5|6');
  });
  check('IDs survive a save and reload', () => {
    const saved = JSON.parse(JSON.stringify(applyEdits(base, { op: 'remove', id: 'b4' }).doc));
    return expect(ids(applyEdits(saved, p('x')).doc), 'b1,b2,b3,b5');
  });
  check('retype keeps the ID and replaces fields', () => {
    const d = applyEdits(base, { op: 'retype', id: 'b2', type: 'quote', fields: { text: 'two', style: 'pull' } }).doc;
    return expect(JSON.stringify(d.blocks[1]), '{"id":"b2","type":"quote","fields":{"text":"two","style":"pull"}}');
  });
  check('a batch is all or nothing', () => {
    const before = JSON.stringify(base);
    const problem = throws(() => applyEdits(base, [p('x'), { op: 'remove', id: 'b99' }]), 'Edit 2 (remove): there is no block "b99"');
    return problem || expect(JSON.stringify(base), before);
  });
  check('unknown anchor is refused', () => throws(() => applyEdits(base, { op: 'insert', type: 'image', where: 'above', anchor: 'b9' }), 'no block "b9"'));
  check('unknown op is refused', () => throws(() => applyEdits(base, { op: 'swap' }), 'unknown op "swap"'));
  check('bad where is refused', () => throws(() => applyEdits(base, { op: 'move', id: 'b1', where: 'sideways' }), '`where` must be one of'));
  check('a missing nextId is rebuilt from the blocks', () => {
    const legacy = { ...base, nextId: undefined };
    return expect(ids(applyEdits(legacy, p('x')).doc), 'b1,b2,b3,b4,b5');
  });

  check('template: escaped, raw and missing', () => expect(renderTemplate('<p title="{{a}}">{{{b}}}{{c}}</p>', { a: 'x"<y', b: '<em>z</em>' }), '<p title="x&quot;&lt;y"><em>z</em></p>'));
  check('template: sections and arrays', () => expect(renderTemplate('{{#on}}yes{{/on}}{{^off}}no{{/off}}<ul>{{#items}}<li>{{{.}}}</li>{{/items}}</ul>', { on: true, items: ['a', 'b'] }), 'yesno<ul><li>a</li><li>b</li></ul>'));
  check('template: object items and parent lookup', () => expect(renderTemplate('{{#rows}}{{n}}{{sep}}{{/rows}}', { sep: ';', rows: [{ n: 1 }, { n: 2 }] }), '1;2;'));
  check('template: standalone section lines leave no gap', () => expect(renderTemplate('a\n{{#x}}\nb\n{{/x}}\nc', { x: 1 }), 'a\nb\nc'));
  check('template: json helper is comment-safe', () => expect(renderTemplate('{{json u}}', { u: 'a--b<"' }), '"a\\u002d\\u002db\\u003c\\u0022"'));
  check('md: a link target cannot end the link or open an expression', () => expect(inlineToMd('<a href="https://e.com/x) {y} (">hi</a>'), '[hi](https://e.com/x%29%20%7By%7D%20%28)'));
  check('md: code holding a backtick gets a longer delimiter', () => expect(inlineToMd('<code>a` {y} `b</code>'), '``a` {y} `b``'));
  check('json: a trailing backslash survives', () => expect(JSON.parse(blockJson({ u: 'a\\' })).u + JSON.parse(blockJson({ u: 'q"\\' })).u, 'a\\q"\\'));
  check('entities: an out-of-range code is left alone', () => expect(decodeEntities('x &#1114112; &#xD800; &#65;'), 'x &#1114112; &#xD800; A'));
  check('template: fence helper outgrows the code', () => expect(renderTemplate('{{fence c}}|{{fence d}}', { c: 'a\n````\nb', d: 'x' }), '`````|```'));
  check('template: md helper', () => expect(renderTemplate('{{md t}}', { t: 'a <strong>b</strong> <a href="https://example.com/x_y">c*</a> <code>d_e</code>' }), 'a **b** [c\\*](https://example.com/x_y) `d_e`'));
  check('template: mdx mode escapes braces', () => expect(renderTemplate('{{t}}', { t: '{x} <y>' }, 'mdx'), '\\{x\\} \\<y\\>'));
  check('template: unclosed section is an error', () => throws(() => renderTemplate('{{#a}}x', {}), 'never closes'));
  check('inline: unknown tags are escaped, unsafe hrefs dropped', () => expect(sanitizeInline('<b>x</b> & <a href="javascript:alert(1)">y</a> <em>z</em>'), '&lt;b&gt;x&lt;/b&gt; &amp; <a>y</a> <em>z</em>'));
  check('inline: links can be stripped', () => expect(sanitizeInline('<a href="https://example.com">y</a>', 'strip'), '<u class="link">y</u>'));
  check('templateData: defaults, enum flags and provider', () => {
    const component = { name: 'video', fields: [
      { name: 'url', type: 'url', hosts: { 'youtube.com': 'youtube' } },
      { name: 'size', type: 'enum', values: ['s', 'l'], default: 's' },
    ] };
    const d = templateData({ fields: { url: 'https://www.youtube.com/watch?v=1' } }, component);
    return expect(`${d.urlProvider}|${d.urlProvider_youtube}|${d.size}|${d.size_s}`, 'youtube|true|s|true');
  });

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
  const [command, path, ...rest] = argv;
  if (command === '--self-test') return selfTest();
  if (command === 'new' && path) {
    let target;
    let title;
    try { target = flagValue(rest, '--target') ?? null; title = flagValue(rest, '--title') ?? ''; } catch (err) { console.error(`ERROR ${err.message}`); return 1; }
    if (target !== null && !TARGETS.includes(target)) {
      console.error(`ERROR --target must be one of: ${TARGETS.join(', ')}.`);
      return 1;
    }
    writeFileSync(path, JSON.stringify(createDoc({ title, target }), null, 2) + '\n');
    console.log(`OK    wrote ${path}`);
    return 0;
  }
  if (command === 'apply' && path && rest[0]) {
    try {
      const { doc, changed, removed } = applyEdits(loadDoc(path), JSON.parse(rest[0]));
      writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
      console.log(`OK    changed: ${changed.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}`);
      return 0;
    } catch (err) {
      console.error(`ERROR ${err.message}`);
      return 1;
    }
  }
  console.error("Usage: content-model.mjs new <content.json> [--title ...] [--target ...] | apply <content.json> '<ops JSON>' | --self-test");
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
