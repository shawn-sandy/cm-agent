#!/usr/bin/env node
// Validates a content.json document against the component manifests.
// No dependencies — runs on any Node 18+.
//
// Usage:
//   node validate-content.mjs <content.json> [--target wordpress|astro] [--sync <cms-sync.json>] [--components <dir>]
//   node validate-content.mjs --self-test
//
// With --target it also serializes the document and checks the output.
// For the target (--target, or the document's own) it prints a WARN line for each
// block whose component is not native there. cms-sync.json `capabilities` win over
// the manifests; the file is read from --sync, beside content.json, or the cwd.
// Exit 0 = valid. Exit 1 = errors, one per line on stderr as `path: message`.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  flagValue, META_KEY, ID_RE, TARGETS, hostOf, inlineTokens, isRemote, loadComponents, loadDoc,
} from './content-model.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SAFE_HREF = /^(https?:|mailto:)/i;

function checkInline(value, path, errors) {
  if (typeof value !== 'string') { errors.push(`${path}: must be text.`); return; }
  const open = [];
  for (const t of inlineTokens(value)) {
    if (!t.tag || t.tag === 'br') continue;
    if (t.close) {
      if (open.pop() !== t.tag) { errors.push(`${path}: closes <${t.tag}> that is not open.`); return; }
    } else {
      open.push(t.tag);
      if (t.tag === 'a' && !(t.href && SAFE_HREF.test(t.href))) errors.push(`${path}: a link needs an http, https or mailto href.`);
    }
  }
  if (open.length) errors.push(`${path}: <${open.pop()}> is never closed.`);
}

// Characters that would end a Markdown link target or open an MDX expression.
const UNSAFE_IN_LINK = /[\s(){}<>`"\\]/;

function checkFields(fields, values, path, errors) {
  if (!isObject(values)) { errors.push(`${path}: must be an object.`); return; }
  const known = new Set(fields.map((f) => f.name));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) errors.push(`${path}.${key}: is not a field of this component. Fields: ${[...known].join(', ') || 'none'}.`);
  }
  for (const f of fields) {
    const at = `${path}.${f.name}`;
    const v = values[f.name];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) {
      if (f.required && !(f.requiredUnless && values[f.requiredUnless] === true)) {
        errors.push(`${at}: is required${f.requiredUnless ? ` unless \`${f.requiredUnless}\` is true` : ''}.`);
      }
      continue;
    }
    switch (f.type) {
      case 'string':
      case 'text':
        if (typeof v !== 'string') errors.push(`${at}: must be text.`);
        else if (f.type === 'string' && /[\r\n]/.test(v)) errors.push(`${at}: must be one line.`);
        else if (f.pattern && !new RegExp(f.pattern).test(v)) errors.push(`${at}: is ${JSON.stringify(v)}, which does not fit the pattern ${f.pattern}.`);
        break;
      case 'inline':
        checkInline(v, at, errors);
        break;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`${at}: must be a number.`);
        break;
      case 'boolean':
        if (typeof v !== 'boolean') errors.push(`${at}: must be true or false.`);
        break;
      case 'enum':
        if (!(f.values || []).includes(v)) errors.push(`${at}: is ${JSON.stringify(v)}. Must be one of: ${(f.values || []).join(', ')}.`);
        break;
      case 'url': {
        const host = typeof v === 'string' && /^https?:\/\//i.test(v) ? hostOf(v) : null;
        if (!host) errors.push(`${at}: must be an http or https URL.`);
        else if (UNSAFE_IN_LINK.test(v)) errors.push(`${at}: must not contain spaces, brackets, braces, quotes or backticks. Percent-encode them.`);
        else if (f.hosts && !Object.hasOwn(f.hosts, host)) errors.push(`${at}: ${host} is not supported here. Use a link from: ${Object.keys(f.hosts).join(', ')}.`);
        break;
      }
      case 'media':
        if (typeof v !== 'string') errors.push(`${at}: must be a file path or a URL.`);
        else if (isRemote(v) && !/^https?:\/\//i.test(v)) errors.push(`${at}: a media URL must be http or https.`);
        else if (UNSAFE_IN_LINK.test(v)) errors.push(`${at}: must not contain spaces, brackets, braces, quotes or backticks. Rename the file or encode the URL.`);
        break;
      case 'list':
        if (!Array.isArray(v)) errors.push(`${at}: must be a list.`);
        else v.forEach((item, i) => checkInline(item, `${at}[${i}]`, errors));
        break;
      case 'items':
        if (!Array.isArray(v)) errors.push(`${at}: must be a list.`);
        else v.forEach((item, i) => checkFields(f.fields || [], item, `${at}[${i}]`, errors));
        break;
      default:
        errors.push(`${at}: the manifest gives it the unknown type "${f.type}".`);
    }
  }
}

/**
 * @param {{byName: Record<string, object>}} components from loadComponents()
 * @returns {string[]} errors, each `path: message`
 */
export function validateContent(doc, components) {
  const errors = [];
  if (!isObject(doc)) return ['(document): must be a JSON object.'];
  if (doc.version !== 1) errors.push('version: must be 1.');
  if (typeof doc.title !== 'string') errors.push('title: must be text.');
  if (doc.target !== null && !TARGETS.includes(doc.target)) errors.push(`target: must be null or one of: ${TARGETS.join(', ')}.`);
  if (doc.meta !== undefined && !isObject(doc.meta)) errors.push('meta: must be an object.');
  else for (const key of Object.keys(doc.meta || {})) {
    if (!META_KEY.test(key) || key === 'title') errors.push(`meta: the key ${JSON.stringify(key)} is not allowed. Use a plain name, and set the title on the document.`);
  }
  if (!Array.isArray(doc.blocks)) return [...errors, 'blocks: must be a list.'];

  const seen = new Map();
  let highest = 0;
  doc.blocks.forEach((block, i) => {
    const at = `blocks[${i}]`;
    if (!isObject(block)) { errors.push(`${at}: must be an object.`); return; }
    if (typeof block.id !== 'string' || !ID_RE.test(block.id)) errors.push(`${at}.id: must look like b1, b2, b3.`);
    else {
      if (seen.has(block.id)) errors.push(`${at}.id: "${block.id}" is already used by blocks[${seen.get(block.id)}].`);
      seen.set(block.id, i);
      highest = Math.max(highest, Number(block.id.slice(1)));
    }
    const component = Object.hasOwn(components.byName, block.type) ? components.byName[block.type] : null;
    if (!component) { errors.push(`${at}.type: "${block.type}" is not a component. Components: ${Object.keys(components.byName).sort().join(', ')}.`); return; }
    checkFields(component.fields, block.fields, `${at}.fields`, errors);
  });
  if (!Number.isInteger(doc.nextId) || doc.nextId <= highest) errors.push(`nextId: must be a whole number above every block ID (at least ${highest + 1}).`);
  return errors;
}

/** What a target cannot take, checked before serializing. */
export function checkTarget(doc, components, target) {
  const errors = [];
  if (!TARGETS.includes(target)) return [`--target: must be one of: ${TARGETS.join(', ')}.`];
  const walk = (fields, values, path, type) => {
    for (const f of fields) {
      const v = values?.[f.name];
      if (v === undefined || v === null) continue;
      const at = `${path}.${f.name}`;
      if (f.type === 'media' && target === 'wordpress' && typeof v === 'string' && !isRemote(v)) {
        errors.push(`${at}: is a local file. It is uploaded in the publish step (see media.md).`);
      }
      if (type === 'code' && f.name === 'code' && target === 'astro' && String(v).includes('```')) {
        errors.push(`${at}: contains a \`\`\` line, which would end the code fence early.`);
      }
      if (f.type === 'items' && Array.isArray(v)) v.forEach((item, i) => walk(f.fields || [], item, `${at}[${i}]`, type));
    }
  };
  doc.blocks.forEach((block, i) => {
    const component = components.byName[block.type];
    if (component) walk(component.fields, block.fields, `blocks[${i}].fields`, block.type);
  });
  return errors;
}

const BLOCK_COMMENT_RE = /<!--\s+(\/)?wp:([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?)\s+(?:(\{[\s\S]*?\})\s+)?(\/)?-->/g;

/** Checks serialized output: balanced WordPress block comments, or MDX that will parse. */
export function checkOutput(output, target) {
  const errors = [];
  if (target === 'wordpress') {
    const open = [];
    for (const m of output.matchAll(BLOCK_COMMENT_RE)) {
      const [, closing, name, attrs, selfClosing] = m;
      if (attrs) {
        try { JSON.parse(attrs); } catch { errors.push(`output: the wp:${name} comment has attributes that are not JSON.`); }
      }
      if (selfClosing) continue;
      if (!closing) open.push(name);
      else if (open.pop() !== name) { errors.push(`output: <!-- /wp:${name} --> closes a block that is not open.`); break; }
    }
    if (open.length) errors.push(`output: wp:${open.pop()} is never closed.`);
    if (!/<!--\s+wp:/.test(output) && output.trim()) errors.push('output: contains no block markup.');
  } else {
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(output);
    if (!fm) errors.push('output: must start with frontmatter between --- lines.');
    else if (!/^title:/m.test(fm[1])) errors.push('output: the frontmatter has no title.');
    const body = fm ? output.slice(fm[0].length) : output;
    // A fence closes only on a line of the same character, at least as long, with nothing after it.
    let fence = null;
    const prose = [];
    for (const line of body.split('\n')) {
      const mark = /^(`{3,}|~{3,})(.*)$/.exec(line);
      if (!fence) {
        if (mark) fence = mark[1];
        else prose.push(line);
      } else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    }
    if (fence) errors.push('output: a code fence is never closed.');
    const outsideCode = prose.join('\n').replace(/(`+)[^\n]*?\1/g, '');
    if (/(?<!\\)<!--/.test(outsideCode)) errors.push('output: contains an HTML comment, which MDX cannot parse. Use {/* … */} instead.');
  }
  return errors;
}

// --- self-test -----------------------------------------------------------------

async function selfTest() {
  const components = {
    byName: {
      paragraph: { name: 'paragraph', fields: [{ name: 'text', type: 'inline', required: true }] },
      heading: { name: 'heading', fields: [{ name: 'text', type: 'inline', required: true }, { name: 'level', type: 'enum', values: [2, 3, 4], default: 2 }] },
      image: { name: 'image', fields: [
        { name: 'src', type: 'media', required: true },
        { name: 'alt', type: 'string', required: true, requiredUnless: 'decorative' },
        { name: 'decorative', type: 'boolean' },
        { name: 'mediaId', type: 'number' },
      ] },
      gallery: { name: 'gallery', fields: [{ name: 'images', type: 'items', required: true, fields: [
        { name: 'src', type: 'media', required: true },
        { name: 'alt', type: 'string', required: true, requiredUnless: 'decorative' },
        { name: 'decorative', type: 'boolean' },
      ] }] },
      video: { name: 'video', fields: [{ name: 'url', type: 'url', required: true, hosts: { 'youtube.com': 'youtube', 'youtu.be': 'youtube', 'vimeo.com': 'vimeo' } }] },
      list: { name: 'list', fields: [{ name: 'items', type: 'list', required: true }] },
      code: { name: 'code', fields: [{ name: 'code', type: 'text', required: true }, { name: 'language', type: 'string', pattern: '^[\\w+#.-]+$' }] },
      html: { name: 'html', fields: [{ name: 'html', type: 'text', required: true }] },
    },
  };
  const valid = () => ({
    version: 1, title: 'Spring garden notes', target: 'wordpress', meta: {}, nextId: 8,
    blocks: [
      { id: 'b1', type: 'heading', fields: { text: 'Soil', level: 3 } },
      { id: 'b2', type: 'paragraph', fields: { text: 'Warm <em>weeks</em> and <a href="https://example.com">a link</a>.' } },
      { id: 'b3', type: 'image', fields: { src: 'https://example.com/a.jpg', alt: 'Raised beds', mediaId: 12 } },
      { id: 'b4', type: 'video', fields: { url: 'https://www.youtube.com/watch?v=abc' } },
      { id: 'b5', type: 'image', fields: { src: 'beds.jpg', decorative: true } },
      { id: 'b7', type: 'gallery', fields: { images: [{ src: 'a.jpg', alt: 'A' }, { src: 'b.jpg', decorative: true }] } },
    ],
  });
  const failures = [];
  let cases = 0;
  const run = (name, errors, expected) => {
    cases += 1;
    if (expected === null) {
      if (errors.length) failures.push(`${name}: expected valid, got: ${errors.join(' | ')}`);
    } else if (!errors.some((e) => e.startsWith(expected))) {
      failures.push(`${name}: expected an error starting "${expected}", got: ${errors.join(' | ') || 'no errors'}`);
    }
  };
  const check = (name, mutate, expected) => { const d = valid(); mutate(d); run(name, validateContent(d, components), expected); };

  check('valid document', () => {}, null);
  check('valid with no target yet', (d) => { d.target = null; }, null);
  check('duplicate ID', (d) => { d.blocks[1].id = 'b1'; }, 'blocks[1].id: "b1" is already used');
  check('malformed ID', (d) => { d.blocks[0].id = 'block-1'; }, 'blocks[0].id: must look like');
  check('image with no alt text', (d) => { delete d.blocks[2].fields.alt; }, 'blocks[2].fields.alt: is required unless `decorative` is true');
  check('gallery image with no alt text', (d) => { delete d.blocks[5].fields.images[0].alt; }, 'blocks[5].fields.images[0].alt: is required');
  check('YouTube block given another host', (d) => { d.blocks[3].fields.url = 'https://example.com/watch?v=abc'; }, 'blocks[3].fields.url: example.com is not supported');
  check('video URL that is not http', (d) => { d.blocks[3].fields.url = 'ftp://youtube.com/x'; }, 'blocks[3].fields.url: must be an http or https URL');
  check('unknown component', (d) => { d.blocks[0].type = 'carousel'; }, 'blocks[0].type: "carousel" is not a component');
  check('unknown field', (d) => { d.blocks[1].fields.colour = 'red'; }, 'blocks[1].fields.colour: is not a field');
  check('missing required field', (d) => { d.blocks[1].fields = {}; }, 'blocks[1].fields.text: is required');
  check('enum outside its values', (d) => { d.blocks[0].fields.level = 7; }, 'blocks[0].fields.level: is 7');
  check('wrong type for a number', (d) => { d.blocks[2].fields.mediaId = '12'; }, 'blocks[2].fields.mediaId: must be a number');
  check('unsafe link', (d) => { d.blocks[1].fields.text = '<a href="javascript:x">y</a>'; }, 'blocks[1].fields.text: a link needs');
  check('unclosed inline tag', (d) => { d.blocks[1].fields.text = '<strong>bold'; }, 'blocks[1].fields.text: <strong> is never closed');
  check('nextId not above the IDs', (d) => { d.nextId = 7; }, 'nextId: must be a whole number above');
  check('bad target', (d) => { d.target = 'ghost'; }, 'target: must be null or one of');
  check('blocks not a list', (d) => { d.blocks = {}; }, 'blocks: must be a list');

  run('target: local image refused for WordPress', checkTarget(valid(), components, 'wordpress'), 'blocks[4].fields.src: is a local file');
  run('target: local gallery image refused for WordPress', checkTarget(valid(), components, 'wordpress'), 'blocks[5].fields.images[0].src: is a local file');
  run('target: local image fine for Astro', checkTarget(valid(), components, 'astro'), null);
  check('a link that could end a Markdown link', (d) => { d.blocks[3].fields.url = 'https://youtu.be/x) {y} ('; }, 'blocks[3].fields.url: must not contain');
  check('a media path with braces', (d) => { d.blocks[4].fields.src = 'a{b}.png'; }, 'blocks[4].fields.src: must not contain');
  check('a one-line field with a line break', (d) => { d.blocks[2].fields.alt = 'Raised\nbeds'; }, 'blocks[2].fields.alt: must be one line');
  check('a field that breaks its pattern', (d) => { d.blocks.push({ id: 'b6', type: 'code', fields: { code: 'x', language: 'js`' } }); }, 'blocks[6].fields.language:');
  check('a field that fits its pattern', (d) => { d.blocks.push({ id: 'b6', type: 'code', fields: { code: 'x', language: 'c++' } }); }, null);
  check('a meta key that is not a plain name', (d) => { d.meta = { 'a: b': 1 }; }, 'meta: the key');
  check('a title inside meta', (d) => { d.meta = { title: 'Other' }; }, 'meta: the key');
  run('output: an HTML comment in inline code passes', checkOutput('---\ntitle: "T"\n---\n\nWrite `<!-- note -->` and \\<!-- here.\n', 'astro'), null);
  run('output: balanced blocks pass', checkOutput('<!-- wp:paragraph -->\n<p>x</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:separator /-->', 'wordpress'), null);
  run('output: unclosed block', checkOutput('<!-- wp:paragraph -->\n<p>x</p>', 'wordpress'), 'output: wp:paragraph is never closed');
  run('output: bad attributes', checkOutput('<!-- wp:image {"id":} -->\n<!-- /wp:image -->', 'wordpress'), 'output: the wp:image comment has attributes that are not JSON');
  run('output: MDX passes', checkOutput('---\ntitle: "T"\n---\n\nHello\n\n```js\n<!-- fine in code -->\n```\n', 'astro'), null);
  run('output: a tilde line inside a backtick fence is not a fence', checkOutput('---\ntitle: "T"\n---\n\n```\na\n~~~\n<!-- in code -->\n```\n', 'astro'), null);
  run('output: a longer fence holds a shorter one', checkOutput('---\ntitle: "T"\n---\n\n````\n```\nx\n```\n````\n', 'astro'), null);
  run('output: an unclosed fence is still caught', checkOutput('---\ntitle: "T"\n---\n\n```\na\n~~~\n', 'astro'), 'output: a code fence is never closed');
  run('output: MDX without frontmatter', checkOutput('Hello\n', 'astro'), 'output: must start with frontmatter');
  run('output: MDX with an HTML comment', checkOutput('---\ntitle: "T"\n---\n\n<!-- no -->\n', 'astro'), 'output: contains an HTML comment');

  // Support warnings: never errors, and the site's own table wins over the manifest.
  const withSupport = { byName: { ...components.byName, gallery: { ...components.byName.gallery, support: { wordpress: 'native', astro: 'fallback-images' } } } };
  const warns = (target, capabilities) => checkSupport(valid(), withSupport, target, capabilities);
  const warned = (name, list, expected) => { cases += 1; if (list.join(' | ') !== expected) failures.push(`${name}: got "${list.join(' | ')}"`); };
  warned('a fallback component warns for its target', warns('astro'), 'blocks[5].type: "gallery" (b7) is not native on astro; it publishes as a fallback (images).');
  warned('the same document stays valid', validateContent(valid(), withSupport), '');
  warned('a native target has no warning', warns('wordpress'), '');
  warned('no target, no warning', warns(null), '');
  warned('cms-sync capabilities can make it native', warns('astro', { gallery: 'native' }), '');
  warned('cms-sync capabilities can mark a component unsupported', warns('wordpress', { video: 'unsupported' }),
    'blocks[3].type: "video" (b4) is not supported on wordpress, so it will not publish as composed.');
  warned('a missing cms-sync.json gives no table', Object.keys(readCapabilities('/no/such/cms-sync.json')), '');

  // A file that is not JSON must end in an ERROR line and exit code 1, never an uncaught exception.
  const tmp = mkdtempSync(join(tmpdir(), 'cm-validate-'));
  const say = console.error;
  cases += 1;
  try {
    mkdirSync(join(tmp, 'x'));
    writeFileSync(join(tmp, 'x', 'component.json'), '{bad');
    writeFileSync(join(tmp, 'c.json'), JSON.stringify(valid()));
    console.error = () => {};
    let code = 'threw';
    try { code = await main([join(tmp, 'c.json'), '--components', tmp]); } catch { /* reported below */ }
    console.error = say;
    if (code !== 1) failures.push(`a file that is not JSON: expected exit code 1, got ${code}`);
  } finally {
    console.error = say;
    rmSync(tmp, { recursive: true, force: true });
  }

  if (failures.length) {
    for (const f of failures) console.error(`FAIL  ${f}`);
    console.error(`\n${failures.length} self-test failure(s).`);
    return 1;
  }
  console.log(`OK    self-test passed (${cases} cases).`);
  return 0;
}

/**
 * Components that will not publish as composed. A warning, never an error.
 * @param {Record<string, string>} [capabilities] the site's own table from cms-sync.json; it wins over the manifest
 * @returns {string[]} one warning per block whose component is not native for the target
 */
export function checkSupport(doc, components, target, capabilities = {}) {
  const warnings = [];
  if (!TARGETS.includes(target) || !Array.isArray(doc.blocks)) return warnings;
  doc.blocks.forEach((block, i) => {
    const component = Object.hasOwn(components.byName, block.type) ? components.byName[block.type] : null;
    const level = (Object.hasOwn(capabilities, block.type) ? capabilities[block.type] : component?.support?.[target]) ?? 'native';
    if (level === 'native') return;
    const how = level === 'unsupported'
      ? `is not supported on ${target}, so it will not publish as composed`
      : `is not native on ${target}; it publishes as a fallback (${String(level).replace(/^fallback-/, '')})`;
    warnings.push(`blocks[${i}].type: "${block.type}" (${block.id}) ${how}.`);
  });
  return warnings;
}

/** The `capabilities` table of a cms-sync.json, or {} when the file is missing or has none. */
export function readCapabilities(path) {
  if (!path || !existsSync(path)) return {};
  const table = JSON.parse(readFileSync(path, 'utf8')).capabilities;
  return isObject(table) ? table : {};
}

// --- entry point ---------------------------------------------------------------

/** Runs the command line. Anything thrown by bad input ends as an ERROR line and exit code 1. */
async function main(argv) {
  try {
    return await run(argv);
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    return 1;
  }
}

async function run(argv) {
  if (argv[0] === '--self-test') return selfTest();
  const flag = (name) => flagValue(argv, name);
  const path = argv[0];
  if (!path || path.startsWith('--')) {
    console.error('Usage: validate-content.mjs <content.json> [--target wordpress|astro] [--sync <cms-sync.json>] [--components <dir>] | --self-test');
    return 1;
  }
  let doc;
  try {
    doc = loadDoc(path);
  } catch (err) {
    console.error(`ERROR Cannot read ${path}: ${err.message}`);
    return 1;
  }
  const components = loadComponents(flag('--components'));
  const target = flag('--target');
  let errors = validateContent(doc, components);
  if (!errors.length && argv.includes('--target')) {
    errors = checkTarget(doc, components, target);
    if (!errors.length) {
      const { serialize } = await import('./serialize.mjs');
      errors = checkOutput(serialize(doc, target, { components }), target);
    }
  }
  if (errors.length) {
    for (const e of errors) console.error(`ERROR ${e}`);
    console.error(`\n${path}: ${errors.length} error(s).`);
    return 1;
  }
  if (flag('--sync') && !existsSync(flag('--sync'))) { console.error(`ERROR ${flag('--sync')}: no such file.`); return 1; }
  const syncPath = flag('--sync') || [join(dirname(resolve(path)), 'cms-sync.json'), 'cms-sync.json'].find((p) => existsSync(p));
  let warnings = [];
  try {
    warnings = checkSupport(doc, components, target || doc.target, readCapabilities(syncPath));
  } catch (err) {
    warnings = [`${syncPath}: could not be read (${err.message}).`];
  }
  for (const w of warnings) console.log(`WARN  ${w}`);
  console.log(`OK    ${path} is valid${target ? ` for ${target}` : ''} (${doc.blocks.length} blocks).`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main(process.argv.slice(2)));
