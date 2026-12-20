#!/usr/bin/env node
// Renders content.json as one self-contained HTML preview page: every block in
// order with its ID badge, an insertion point between blocks, and the blocks
// that just changed marked. Loads nothing from the network. No dependencies.
//
// Usage:
//   node render-preview.mjs <content.json> [-o preview.html]
//        [--highlight <id>[,<id>…]] [--diff <previous.json>] [--components <dir>]
//   node render-preview.mjs --self-test
//
// Without -o the page goes to stdout. Exit 1 = the document could not be rendered.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, resolve } from 'node:path';
import {
  escapeHtml, isRemote, loadComponents, loadDoc, renderTemplate, templateData,
} from './content-model.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, '..', 'assets', 'preview.html');
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};
// 1x1 transparent GIF, shown when a local file is missing so the page still renders.
const MISSING = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

/** Local files become data: URLs so the page is one file. URLs pass through. */
export function inlineMedia(baseDir) {
  return (value) => {
    if (isRemote(value)) return /^https?:\/\//i.test(value) ? value : MISSING;
    const path = resolve(baseDir, value);
    const type = MIME[extname(path).toLowerCase()];
    if (!type || !existsSync(path)) return MISSING;
    return `data:${type};base64,${readFileSync(path).toString('base64')}`;
  };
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
 * @param {{components?: object, baseDir?: string, highlight?: string[], previous?: object}} [opts]
 * @returns {string} the whole HTML page
 */
export function renderPreview(doc, opts = {}) {
  const components = opts.components || loadComponents();
  const media = inlineMedia(opts.baseDir || process.cwd());
  const diff = opts.previous ? diffDocs(opts.previous, doc) : { changed: new Map(), removed: [] };
  for (const id of opts.highlight || []) if (!diff.changed.has(id)) diff.changed.set(id, 'changed');

  const parts = [];
  doc.blocks.forEach((block, i) => {
    const component = components.byName[block.type];
    const why = diff.changed.get(block.id);
    const body = component
      ? renderTemplate(component.templates.preview || '', templateData(block, component, { links: 'strip', media }), 'html')
      : `<p class="ph">Unknown component "${escapeHtml(block.type)}"</p>`;
    const label = component ? component.label : block.type;
    const id = escapeHtml(block.id);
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
  return renderTemplate(readFileSync(PAGE, 'utf8'), { title: doc.title || 'Untitled post', summary: notes.join(' '), blocks: parts.join('\n') }, 'html');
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
  check('the title is escaped', plain.includes('<title>Preview: A &amp; B</title>') && plain.includes('<h1 class="post-title">A &amp; B</h1>'));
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
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const path = argv[0];
  if (!path || path.startsWith('-')) {
    console.error('Usage: render-preview.mjs <content.json> [-o preview.html] [--highlight <ids>] [--diff <previous.json>] [--components <dir>] | --self-test');
    return 1;
  }
  try {
    const html = renderPreview(loadDoc(path), {
      components: loadComponents(flag('--components')),
      baseDir: dirname(resolve(path)),
      highlight: flag('--highlight') ? flag('--highlight').split(',').map((s) => s.trim()).filter(Boolean) : [],
      previous: flag('--diff') ? loadDoc(flag('--diff')) : undefined,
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
