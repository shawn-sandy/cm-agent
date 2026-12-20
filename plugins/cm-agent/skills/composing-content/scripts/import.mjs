#!/usr/bin/env node
// Turns an existing post into content.json: Markdown or MDX by headings,
// paragraphs, lists, quotes, images, code and links; WordPress block markup
// block by block. Anything it does not recognise becomes a raw `html` block.
// Nothing is dropped. No dependencies — runs on any Node 18+.
//
// Usage:
//   node import.mjs <post.md|post.mdx|post.html> [--format markdown|wordpress]
//        [--title "..."] [-o content.json]
//   node import.mjs --self-test
//
// The format defaults to wordpress when the file contains `<!-- wp:`, otherwise
// markdown. Without -o the document goes to stdout.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flagValue, decodeEntities, escapeHtml, hostOf, loadComponents } from './content-model.mjs';
import { serialize } from './serialize.mjs';

const hostsOf = (components, name) => components.byName[name]?.fields.find((f) => f.name === 'url')?.hosts || {};

function finish(title, target, meta, blocks) {
  return {
    version: 1, title, target, meta, nextId: blocks.length + 1,
    blocks: blocks.map((b, i) => ({ id: `b${i + 1}`, type: b.type, fields: b.fields })),
  };
}

// --- Markdown ------------------------------------------------------------------

const MD_INLINE = /(`+)([\s\S]+?)\1|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([\s\S]+?)\*\*|\*([^*\s][\s\S]*?)\*|(?<!\w)_([^_\s][\s\S]*?)_(?!\w)|\\([\\`*_{}[\]<>#+\-.!|])|<br\s*\/?>/g;

/** Markdown inline marks to the inline HTML content.json stores. */
export function mdToInline(source) {
  let out = '';
  let last = 0;
  for (const m of source.matchAll(MD_INLINE)) {
    out += escapeHtml(source.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) out += `<code>${escapeHtml(m[2])}</code>`;
    else if (m[3] !== undefined) out += `<a href="${escapeHtml(m[4])}">${mdToInline(m[3])}</a>`;
    else if (m[5] !== undefined) out += `<strong>${mdToInline(m[5])}</strong>`;
    else if (m[6] !== undefined || m[7] !== undefined) out += `<em>${mdToInline(m[6] ?? m[7])}</em>`;
    else if (m[8] !== undefined) out += escapeHtml(m[8]);
    else out += '<br>';
  }
  return out + escapeHtml(source.slice(last));
}

function frontmatterValue(raw) {
  const text = raw.trim();
  try { return JSON.parse(text); } catch { /* not JSON: keep the YAML scalar as text */ }
  // An inline list of plain scalars: [a, "b c"]. Anything nested inside it is refused below.
  const list = /^\[(.*)\]$/.exec(text);
  if (list && !/[[\]{}]/.test(list[1])) return list[1].split(',').map((item) => frontmatterValue(item)).filter((item) => item !== '');
  if (/^[>|[{&*!]/.test(text)) throw new Error(`The frontmatter value ${JSON.stringify(text)} cannot be read without losing part of it. Rewrite it as plain "key: value" lines, or import the post without it.`);
  return text.replace(/^'(.*)'$/, '$1');
}

// True when a line holds JSX, an expression or HTML outside code spans and escapes.
const hasMdx = (line) => /<[A-Za-z/!]|[{}]/.test(line.replace(/(`+)[\s\S]+?\1|\\.|<br\s*\/?>/g, ''));
const IMAGE_LINE = /^!\[([^\]]*)\]\((\S+?)\)$/;
const LIST_LINE = /^([-*+]|\d+[.)])\s+(.*)$/;
const imageFields = (m) => (m[1] ? { src: m[2], alt: mdToInlineText(m[1]) } : { src: m[2], decorative: true });
const mdToInlineText = (s) => s.replace(/\\([\\`*_{}[\]<>#+\-.!|])/g, '$1');

/** @returns {object} a content.json document with target `astro` */
export function importMarkdown(source, components = loadComponents()) {
  let text = source.replace(/\r\n?/g, '\n');
  let title = '';
  const meta = {};
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    text = text.slice(fm[0].length);
    let listKey = null;
    for (const line of fm[1].split('\n')) {
      const item = /^\s+-\s+(.*)$/.exec(line);
      const pair = /^([\w-]+):\s*(.*)$/.exec(line);
      if (item && listKey) meta[listKey].push(frontmatterValue(item[1]));
      else if (pair) {
        listKey = pair[2] === '' ? pair[1] : null;
        meta[pair[1]] = pair[2] === '' ? [] : frontmatterValue(pair[2]);
      } else if (line.trim() && !/^\s*#/.test(line)) {
        // Nested maps and continued values: refuse rather than drop them.
        throw new Error(`The frontmatter line ${JSON.stringify(line)} cannot be read without losing part of it. Rewrite it as plain "key: value" lines, or import the post without it.`);
      }
    }
    if (typeof meta.title === 'string') { title = meta.title; delete meta.title; }
  }
  const videoHosts = hostsOf(components, 'video');
  const embedHosts = hostsOf(components, 'embed');
  const blocks = [];
  const lines = text.split('\n');
  const raw = (chunk) => blocks.push({ type: 'html', fields: { html: chunk.join('\n') } });

  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    // Everything up to the next blank line is one chunk, except code fences, which run to their close.
    const fence = /^(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/.exec(line);
    if (fence) {
      let end = i + 1;
      while (end < lines.length && !new RegExp(`^${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[end])) end++;
      const code = lines.slice(i + 1, end).join('\n');
      blocks.push({ type: 'code', fields: fence[2] ? { code, language: fence[2] } : { code } });
      i = end + 1;
      continue;
    }
    let end = i;
    // These end a paragraph even with no blank line before them: a heading, a fence, a quote,
    // and a bullet or "1." line. A heading is always a chunk of its own.
    const isHeading = (l) => /^#{1,6}\s/.test(l);
    const startsList = (l) => /^([-*+]|1[.)])\s+\S/.test(l);
    const interrupts = (l) => isHeading(l) || /^(`{3,}|~{3,})/.test(l)
      || (/^>/.test(l) && !/^>/.test(lines[i]))
      || (startsList(l) && !LIST_LINE.test(lines[i]) && !/^[>|<]/.test(lines[i]));
    while (end < lines.length && lines[end].trim() && !(end > i && (isHeading(lines[i]) || interrupts(lines[end])))) end++;
    let chunk = lines.slice(i, end);
    i = end;

    // Setext headings: text underlined with === (level 1) or --- (level 2).
    const underline = chunk.length > 1 && /^(=+|-+)\s*$/.exec(chunk[chunk.length - 1]);
    if (underline && !chunk.slice(0, -1).some((l) => /^([>|<#]|[-*+]\s|\d+[.)]\s)/.test(l))) {
      chunk = [`${underline[1][0] === '=' ? '#' : '##'} ${chunk.slice(0, -1).map((l) => l.trim()).join(' ')}`];
    }

    const heading = chunk.length === 1 && /^(#{1,6})\s+(.*?)\s*#*$/.exec(chunk[0]);
    if (!/^(<|import\s|export\s|\||\{)/.test(chunk[0]) && chunk.some(hasMdx)) {
      // Inline JSX, expressions and HTML cannot live in an inline field: kept exactly as written.
      raw(chunk);
    } else if (heading) {
      if (heading[1].length === 1 && !title) { title = mdToInlineText(heading[2]); continue; }
      blocks.push({ type: 'heading', fields: { text: mdToInline(heading[2]), level: Math.min(4, Math.max(2, heading[1].length)) } });
    } else if (chunk.length === 1 && /^(-{3,}|\*{3,}|_{3,})$/.test(chunk[0].trim())) {
      blocks.push({ type: 'divider', fields: {} });
    } else if (chunk.every((l) => IMAGE_LINE.test(l))) {
      const images = chunk.map((l) => imageFields(IMAGE_LINE.exec(l)));
      blocks.push(images.length === 1 ? { type: 'image', fields: images[0] } : { type: 'gallery', fields: { images } });
    } else if (chunk.every((l) => LIST_LINE.test(l))) {
      const ordered = /^\d/.test(chunk[0]);
      blocks.push({ type: 'list', fields: { items: chunk.map((l) => mdToInline(LIST_LINE.exec(l)[2])), ...(ordered ? { ordered: true } : {}) } });
    } else if (chunk.every((l) => /^>/.test(l))) {
      const inner = chunk.map((l) => l.replace(/^>\s?/, ''));
      const citeAt = inner.findIndex((l, n) => n > 0 && /^(—|--)\s+/.test(l) && inner[n - 1] === '');
      const body = (citeAt > 0 ? inner.slice(0, citeAt - 1) : inner).join(' ').trim();
      const callout = /^\*\*(Note|Tip|Warning):\*\*\s+(.*)$/.exec(body);
      if (callout) blocks.push({ type: 'callout', fields: { text: mdToInline(callout[2]), tone: callout[1].toLowerCase() } });
      else if (citeAt > 0) blocks.push({ type: 'quote', fields: { text: mdToInline(body), cite: mdToInline(inner[citeAt].replace(/^(—|--)\s+/, '')) } });
      else blocks.push({ type: 'quote', fields: { text: mdToInline(body) } });
    } else if (/^(<|import\s|export\s|\||\{)/.test(chunk[0]) || chunk.some((l) => /^\s+([-*+]|\d+[.)])\s/.test(l))) {
      // HTML, JSX, tables, expressions and nested lists: kept exactly as written.
      raw(chunk);
    } else {
      // Two trailing spaces or a trailing backslash is a hard line break.
      const joined = chunk.map((l, n) => (n < chunk.length - 1 && /( {2,}|\\)$/.test(l) ? `${l.replace(/( {2,}|\\)$/, '')}<br>` : `${l} `)).join('').trim();
      const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(joined);
      const host = link && mdToInlineText(link[1]) === link[2] ? hostOf(link[2]) : null;
      if (host && Object.hasOwn(videoHosts, host)) blocks.push({ type: 'video', fields: { url: link[2] } });
      else if (host && Object.hasOwn(embedHosts, host)) blocks.push({ type: 'embed', fields: { url: link[2] } });
      else blocks.push({ type: 'paragraph', fields: { text: mdToInline(joined) } });
    }
  }
  return finish(title, 'astro', meta, blocks);
}

// --- WordPress block markup ----------------------------------------------------

const COMMENT_RE = /<!--\s+(\/)?wp:([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?)\s+(?:(\{[\s\S]*?\})\s+)?(\/)?-->/g;

/** Top-level blocks, with the text between them kept as `freeform`. */
export function parseBlocks(source) {
  const out = [];
  let depth = 0;
  let open = null;
  let last = 0;
  const freeform = (to) => { if (source.slice(last, to).trim()) out.push({ name: null, raw: source.slice(last, to).trim() }); };
  for (const m of source.matchAll(COMMENT_RE)) {
    const [whole, closing, name, attrs, selfClosing] = m;
    if (depth === 0 && !closing) {
      freeform(m.index);
      let parsed = {};
      try { parsed = attrs ? JSON.parse(attrs) : {}; } catch { parsed = null; }
      open = { name: name.replace(/^core\//, ''), attrs: parsed, start: m.index, innerStart: m.index + whole.length };
      if (selfClosing) { out.push({ ...open, inner: '', raw: whole }); last = m.index + whole.length; open = null; continue; }
    }
    if (selfClosing) continue;
    depth += closing ? -1 : 1;
    if (depth === 0 && open) {
      out.push({ ...open, inner: source.slice(open.innerStart, m.index), raw: source.slice(open.start, m.index + whole.length) });
      last = m.index + whole.length;
      open = null;
    }
    if (depth < 0) depth = 0;
  }
  if (open) { out.push({ name: null, raw: source.slice(open.start).trim() }); last = source.length; }
  freeform(source.length);
  return out;
}

// True when HTML holds nothing an inline field would have to escape or drop.
const inlineOnly = (html) => !/</.test(html.replace(/<\/?(?:strong|em|code)>|<br\s*\/?>|<a href="[^"]*">|<\/a>/g, ''));
const only = (attrs, keys) => attrs !== null && Object.keys(attrs).every((k) => keys.includes(k));
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? decodeEntities(m[1]) : null; };
const caption = (inner) => /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(inner)?.[1];

function imageFromBlock(block) {
  if (!only(block.attrs, ['id', 'sizeSlug', 'linkDestination']) || /<a[\s>]/.test(block.inner.replace(/<figcaption[\s\S]*$/, ''))) return null;
  const img = /<img\s[^>]*>/.exec(block.inner);
  const src = img && attr(img[0], 'src');
  if (!src) return null;
  const alt = attr(img[0], 'alt');
  const fields = { src, ...(alt ? { alt } : { decorative: true }) };
  if (typeof block.attrs.id === 'number') fields.mediaId = block.attrs.id;
  if (caption(block.inner)) fields.caption = caption(block.inner);
  return fields;
}

/** One parsed block to `{type, fields}`, or null when it should stay raw. */
function fromBlock(block, components) {
  const { name, attrs, inner } = block;
  if (attrs === null) return null;
  switch (name) {
    case 'paragraph': {
      const m = /^\s*<p>([\s\S]*)<\/p>\s*$/.exec(inner);
      return m && only(attrs, []) && inlineOnly(m[1]) ? { type: 'paragraph', fields: { text: m[1] } } : null;
    }
    case 'heading': {
      const m = /^\s*<h([2-4])(?: class="wp-block-heading")?>([\s\S]*)<\/h\1>\s*$/.exec(inner);
      return m && only(attrs, ['level']) && inlineOnly(m[2]) ? { type: 'heading', fields: { text: m[2], level: Number(m[1]) } } : null;
    }
    case 'list': {
      const items = parseBlocks(inner.replace(/^\s*<[ou]l[^>]*>|<\/[ou]l>\s*$/g, ''));
      if (!only(attrs, ['ordered']) || !items.length || items.some((b) => b.name !== 'list-item' || /<!--\s+wp:/.test(b.inner))) return null;
      const texts = items.map((b) => /^\s*<li>([\s\S]*)<\/li>\s*$/.exec(b.inner)?.[1]);
      if (texts.some((t) => t === undefined || !inlineOnly(t))) return null;
      return { type: 'list', fields: { items: texts, ...(attrs.ordered ? { ordered: true } : {}) } };
    }
    case 'quote': {
      const paragraphs = [...inner.matchAll(/<p>([\s\S]*?)<\/p>/g)];
      if (!only(attrs, []) || paragraphs.length !== 1) return null;
      const cite = /<cite>([\s\S]*?)<\/cite>/.exec(inner);
      if (!inlineOnly(paragraphs[0][1]) || (cite && !inlineOnly(cite[1]))) return null;
      return { type: 'quote', fields: { text: paragraphs[0][1], ...(cite ? { cite: cite[1] } : {}) } };
    }
    case 'pullquote': {
      const paragraphs = [...inner.matchAll(/<p>([\s\S]*?)<\/p>/g)];
      if (!only(attrs, []) || paragraphs.length !== 1) return null;
      const cite = /<cite>([\s\S]*?)<\/cite>/.exec(inner);
      if (!inlineOnly(paragraphs[0][1]) || (cite && !inlineOnly(cite[1]))) return null;
      return { type: 'quote', fields: { text: paragraphs[0][1], ...(cite ? { cite: cite[1] } : {}), style: 'pull' } };
    }
    case 'group': {
      const tone = /^is-style-callout is-callout-(note|tip|warning)$/.exec(attrs.className || '');
      const paragraphs = [...inner.matchAll(/<p>([\s\S]*?)<\/p>/g)];
      return tone && only(attrs, ['className']) && paragraphs.length === 1 && inlineOnly(paragraphs[0][1]) ? { type: 'callout', fields: { text: paragraphs[0][1], tone: tone[1] } } : null;
    }
    case 'image': {
      const fields = imageFromBlock(block);
      return fields ? { type: 'image', fields } : null;
    }
    case 'gallery': {
      const figure = /^\s*<figure[^>]*>([\s\S]*)<\/figure>\s*$/.exec(inner);
      const images = figure ? parseBlocks(figure[1].replace(/<figcaption[^>]*>[\s\S]*?<\/figcaption>\s*$/, '')) : [];
      const fields = images.map((b) => (b.name === 'image' ? imageFromBlock(b) : null));
      if (!only(attrs, ['linkTo']) || !fields.length || fields.some((f) => !f || f.caption)) return null;
      const cap = figure && /<figcaption[^>]*>([\s\S]*?)<\/figcaption>\s*$/.exec(figure[1]);
      return { type: 'gallery', fields: { images: fields, ...(cap ? { caption: cap[1] } : {}) } };
    }
    case 'embed': {
      const host = typeof attrs.url === 'string' ? hostOf(attrs.url) : null;
      if (!host || !only(attrs, ['url', 'type', 'providerNameSlug', 'responsive'])) return null;
      const cap = caption(inner);
      if (Object.hasOwn(hostsOf(components, 'video'), host)) return { type: 'video', fields: { url: attrs.url, ...(cap ? { caption: cap } : {}) } };
      return Object.hasOwn(hostsOf(components, 'embed'), host) && !cap ? { type: 'embed', fields: { url: attrs.url } } : null;
    }
    case 'audio': {
      const tag = /<audio\s[^>]*>/.exec(inner);
      const src = tag && attr(tag[0], 'src');
      if (!src || !only(attrs, ['id'])) return null;
      const cap = caption(inner);
      return { type: 'audio', fields: { src, ...(cap ? { caption: cap } : {}), ...(typeof attrs.id === 'number' ? { mediaId: attrs.id } : {}) } };
    }
    case 'buttons': {
      const buttons = parseBlocks(inner.replace(/^\s*<div[^>]*>|<\/div>\s*$/g, ''));
      const link = buttons.length === 1 && buttons[0].name === 'button' && /<a class="wp-block-button__link wp-element-button" href="([^"]*)">([^<]*)<\/a>/.exec(buttons[0].inner);
      return link && only(attrs, []) && only(buttons[0].attrs, []) ? { type: 'button', fields: { text: decodeEntities(link[2]), url: decodeEntities(link[1]) } } : null;
    }
    case 'separator':
      return only(attrs, []) ? { type: 'divider', fields: {} } : null;
    case 'code': {
      const m = /^\s*<pre class="wp-block-code"><code>([\s\S]*)<\/code><\/pre>\s*$/.exec(inner);
      return m && only(attrs, []) ? { type: 'code', fields: { code: decodeEntities(m[1]) } } : null;
    }
    case 'html':
      return only(attrs, []) ? { type: 'html', fields: { html: inner.replace(/^\n|\n$/g, '') } } : null;
    default:
      return null;
  }
}

/** @returns {object} a content.json document with target `wordpress` */
export function importWordPress(source, { title = '', components = loadComponents() } = {}) {
  const blocks = parseBlocks(source.replace(/\r\n?/g, '\n')).map((block) => {
    const known = block.name ? fromBlock(block, components) : null;
    return known || { type: 'html', fields: { html: block.raw } };
  });
  return finish(title, 'wordpress', {}, blocks);
}

// --- self-test -----------------------------------------------------------------

const squash = (s) => s.replace(/\s+/g, ' ').trim();

function selfTest() {
  const components = loadComponents();
  const failures = [];
  let cases = 0;
  const check = (name, ok, detail = '') => { cases += 1; if (!ok) failures.push(`${name}${detail ? `:\n  ${detail}` : ''}`); };
  const types = (doc) => doc.blocks.map((b) => b.type).join(',');

  const md = [
    '---', 'title: "Spring garden notes"', 'pubDate: "2026-03-01"', 'tags: ["soil","beds"]', '---', '',
    '## Where the beds go', '',
    'The first warm week *always* arrives early. See the [frost dates](https://example.com/frost) and `plan_ahead`.', '',
    '![Raised beds](./beds.jpg)', '',
    '- Clear the **old mulch**', '- Test the soil', '',
    '1. First', '1. Second', '',
    '> A garden is a slow conversation.', '>', '> — A neighbour', '',
    '> **Tip:** Water early.', '',
    '[https://www.youtube.com/watch?v=abc](https://www.youtube.com/watch?v=abc)', '',
    '[https://bsky.app/profile/example.com/post/3k](https://bsky.app/profile/example.com/post/3k)', '',
    '```js', 'const beds = 4;', '', 'beds < 6;', '```', '',
    '---', '',
    '| Bed | Crop |', '| --- | --- |', '| 1 | Peas |', '',
    '<Chart data={yields} />', '',
  ].join('\n');
  const fromMd = importMarkdown(md, components);
  check('markdown: block types in order', types(fromMd) === 'heading,paragraph,image,list,list,quote,callout,video,embed,code,divider,html,html', types(fromMd));
  check('markdown: frontmatter becomes title and meta', fromMd.title === 'Spring garden notes' && JSON.stringify(fromMd.meta) === '{"pubDate":"2026-03-01","tags":["soil","beds"]}', JSON.stringify(fromMd.meta));
  check('markdown: inline marks become inline HTML', fromMd.blocks[1].fields.text === 'The first warm week <em>always</em> arrives early. See the <a href="https://example.com/frost">frost dates</a> and <code>plan_ahead</code>.', fromMd.blocks[1].fields.text);
  check('markdown: an unknown block survives as raw html', fromMd.blocks[11].fields.html === '| Bed | Crop |\n| --- | --- |\n| 1 | Peas |' && fromMd.blocks[12].fields.html === '<Chart data={yields} />');
  check('markdown: IDs run b1..bN and nextId follows', fromMd.blocks.every((b, i) => b.id === `b${i + 1}`) && fromMd.nextId === fromMd.blocks.length + 1);
  const backToMd = serialize(fromMd, 'astro', { components });
  check('markdown: import then serialize round-trips', squash(backToMd) === squash(md), `expected ${JSON.stringify(squash(md))}\n  got      ${JSON.stringify(squash(backToMd))}`);
  const info = importMarkdown('```js title="a.js"\nconst a = 1;\n\nconst b = 2;\n```', components).blocks;
  check('markdown: a fence with extra info is still code', info.length === 1 && info[0].type === 'code' && info[0].fields.language === 'js' && info[0].fields.code === 'const a = 1;\n\nconst b = 2;', JSON.stringify(info));
  check('markdown: an inline yaml list is read', JSON.stringify(importMarkdown('---\ntitle: T\ntags: [a, "b c"]\n---\nx', components).meta) === '{"tags":["a","b c"]}');
  const lossy = (fm) => { try { importMarkdown(`---\n${fm}\n---\nx`, components); return false; } catch (err) { return /frontmatter/.test(err.message); } };
  check('markdown: frontmatter it cannot read is refused, not dropped', lossy('author:\n  name: Ann') && lossy('description: >\n  folded text') && lossy('a: |\n  b'));
  const loose = importMarkdown('Intro text\n- one\n- two\n\nSetext Heading\n==============\n\nSub\n---\n\nline one  \nline two\\\nline three', components);
  check('markdown: a list right after a paragraph, setext headings and hard breaks', types(loose) === 'paragraph,list,heading,paragraph' && loose.title === 'Setext Heading' && loose.blocks[2].fields.text === 'Sub' && loose.blocks[3].fields.text === 'line one<br>line two<br>line three', JSON.stringify(loose));
  const styled = importWordPress('<!-- wp:paragraph -->\n<p>Hi <span style="color:red">red</span></p>\n<!-- /wp:paragraph -->\n\n<!-- wp:paragraph -->\n<p>A <a href="https://e.com" target="_blank" rel="noopener">link</a></p>\n<!-- /wp:paragraph -->\n\n<!-- wp:heading -->\n<h2 class="wp-block-heading">A <mark>b</mark></h2>\n<!-- /wp:heading -->', { components });
  check('wordpress: markup the inline field cannot hold stays raw', types(styled) === 'html,html,html', types(styled));
  const tight = importMarkdown('# T\n\n## Heading\nParagraph below.\n\nText\n> quoted\n\nMore\n```js\ncode\n```', components);
  check('markdown: headings, quotes and fences end a paragraph with no blank line', types(tight) === 'heading,paragraph,paragraph,quote,paragraph,code' && tight.blocks[0].fields.text === 'Heading' && tight.blocks[5].fields.code === 'code', JSON.stringify(tight.blocks));
  const jsx = importMarkdown('# T\n\nHello <Badge label="New" /> world.\n\nCount {n} here.\n\nSome <span class="x">html</span>.\n\nPlain `<b>` and \\{x\\} and a<br />break.', components);
  check('markdown: inline JSX, expressions and HTML stay raw', types(jsx) === 'html,html,html,paragraph' && jsx.blocks[0].fields.html === 'Hello <Badge label="New" /> world.', JSON.stringify(jsx.blocks));
  const marked = (open, close) => `<!-- wp:${open} -->\n${close}\n<!-- /wp:${open.split(' ')[0]} -->`;
  const rich = importWordPress([
    marked('quote', '<blockquote class="wp-block-quote"><!-- wp:paragraph -->\n<p>A <mark>red</mark></p>\n<!-- /wp:paragraph --></blockquote>'),
    marked('pullquote', '<figure class="wp-block-pullquote"><blockquote><p>Slow</p><cite>A <span>n</span></cite></blockquote></figure>'),
    marked('group {"className":"is-style-callout is-callout-tip"}', '<div class="wp-block-group is-style-callout is-callout-tip"><!-- wp:paragraph -->\n<p>A <mark>tip</mark></p>\n<!-- /wp:paragraph --></div>'),
  ].join('\n\n'), { components });
  check('wordpress: quotes and callouts with other markup stay raw', types(rich) === 'html,html,html', types(rich));
  check('markdown: a heading 1 becomes the title when there is none', importMarkdown('# Hello\n\nText', components).title === 'Hello');
  check('markdown: yaml lists and bare scalars are read', JSON.stringify(importMarkdown('---\ntitle: Plain\ntags:\n  - a\n  - b\ndraft: true\n---\nx', components).meta) === '{"tags":["a","b"],"draft":true}');

  const every = {
    version: 1, title: 'All', target: 'wordpress', meta: {}, nextId: 20,
    blocks: [
      ['heading', { text: 'Soil', level: 3 }], ['paragraph', { text: 'A &amp; <em>b</em> <a href="https://example.com/">c</a>' }],
      ['list', { items: ['One', '<strong>Two</strong>'], ordered: true }], ['list', { items: ['x'] }],
      ['quote', { text: 'Slow.', cite: 'N' }], ['quote', { text: 'Pull.', style: 'pull' }], ['callout', { text: 'Wait.', tone: 'warning' }],
      ['image', { src: 'https://example.com/a.jpg', alt: 'A "b"', mediaId: 7, caption: 'Cap' }], ['image', { src: 'https://example.com/d.jpg', decorative: true }],
      ['gallery', { images: [{ src: 'https://example.com/1.jpg', alt: 'One', mediaId: 1 }, { src: 'https://example.com/2.jpg', decorative: true }], caption: 'Both' }],
      ['video', { url: 'https://vimeo.com/123', caption: 'Clip' }], ['audio', { src: 'https://example.com/a.mp3', mediaId: 9 }],
      ['embed', { url: 'https://www.tiktok.com/@a/video/1' }], ['button', { text: 'Go & see', url: 'https://example.com/?a=1&b=2' }],
      ['divider', {}], ['code', { code: 'if (a < b && c) { "x" }' }], ['html', { html: '<details>x</details>' }],
    ].map(([type, fields], i) => ({ id: `b${i + 1}`, type, fields })),
  };
  const wp = serialize(every, 'wordpress', { components });
  const fromWp = importWordPress(wp, { title: 'All', components });
  check('wordpress: every component is recognised', types(fromWp) === types(every), types(fromWp));
  check('wordpress: fields survive', JSON.stringify(fromWp.blocks.map((b) => b.fields)) === JSON.stringify(every.blocks.map((b) => b.fields)), JSON.stringify(fromWp.blocks.map((b) => b.fields)));
  check('wordpress: import then serialize round-trips', squash(serialize(fromWp, 'wordpress', { components })) === squash(wp));

  const unknown = '<!-- wp:columns {"align":"wide"} -->\n<div class="wp-block-columns alignwide"><!-- wp:column -->\n<div class="wp-block-column"><!-- wp:paragraph -->\n<p>In a column</p>\n<!-- /wp:paragraph --></div>\n<!-- /wp:column --></div>\n<!-- /wp:columns -->';
  const mixed = `<!-- wp:paragraph -->\n<p>Before</p>\n<!-- /wp:paragraph -->\n\n${unknown}\n\n<!-- wp:paragraph {"align":"center"} -->\n<p class="has-text-align-center">Styled</p>\n<!-- /wp:paragraph -->\n\n<p>Classic text</p>\n\n<!-- wp:spacer {"height":"40px"} /-->`;
  const fromMixed = importWordPress(mixed, { components });
  check('wordpress: unknown, styled, classic and self-closing blocks stay raw', types(fromMixed) === 'paragraph,html,html,html,html', types(fromMixed));
  check('wordpress: a nested unknown block is kept whole', fromMixed.blocks[1].fields.html === unknown);
  check('wordpress: an unknown block survives the round trip', squash(serialize(fromMixed, 'wordpress', { components })) === squash(mixed.replace('<p>Classic text</p>', '<!-- wp:html -->\n<p>Classic text</p>\n<!-- /wp:html -->')),
    serialize(fromMixed, 'wordpress', { components }));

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
    console.error('Usage: import.mjs <post file> [--format markdown|wordpress] [--title "..."] [-o content.json] | --self-test');
    return 1;
  }
  try {
    const source = readFileSync(path, 'utf8');
    const format = flag('--format') ?? (/<!--\s+wp:/.test(source) ? 'wordpress' : 'markdown');
    if (!['markdown', 'wordpress'].includes(format)) throw new Error('--format must be markdown or wordpress.');
    const doc = format === 'wordpress' ? importWordPress(source, { title: flag('--title') ?? '' }) : importMarkdown(source);
    if (flag('--title') !== undefined) doc.title = flag('--title');
    const out = JSON.stringify(doc, null, 2) + '\n';
    if (flag('-o')) {
      writeFileSync(flag('-o'), out);
      console.log(`OK    wrote ${flag('-o')} (${doc.blocks.length} blocks, ${doc.blocks.filter((b) => b.type === 'html').length} kept as raw html)`);
    } else process.stdout.write(out);
    return 0;
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
