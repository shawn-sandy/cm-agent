#!/usr/bin/env node
// Serializes content.json for a CMS: WordPress block markup or Astro MDX.
// Every block is rendered from its component's template for that target.
// No dependencies — runs on any Node 18+.
//
// Usage:
//   node serialize.mjs <content.json> [--target wordpress|astro] [-o <file>] [--json]
//        [--site <astro project dir>] [--components <dir>]
//   node serialize.mjs --detect <astro project dir>
//   node serialize.mjs --self-test
//
// --target defaults to the document's own `target`. --json prints
// { title, content, meta } for publishing-content. --site lets Astro output use
// embed components the site already has. Exit 1 = could not serialize.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { META_KEY, TARGETS, flagValue, loadComponents, loadDoc, renderTemplate, templateData } from './content-model.mjs';

/**
 * What an Astro project offers the serializer.
 * @returns {{mdx: boolean, packages: string[], components: string[]}}
 */
export function detectSite(dir) {
  const found = { mdx: false, packages: [], components: [] };
  const pkgPath = join(dir, 'package.json');
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    found.packages = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort();
    found.mdx = found.packages.includes('@astrojs/mdx');
  }
  const componentsDir = join(dir, 'src', 'components');
  if (existsSync(componentsDir)) {
    found.components = readdirSync(componentsDir).filter((f) => /\.(astro|jsx|tsx|svelte|vue)$/.test(f)).sort();
  }
  return found;
}

function wordpress(doc, components) {
  const blocks = doc.blocks.map((block) => {
    const component = components.byName[block.type];
    if (!component) throw new Error(`Block ${block.id} has the unknown type "${block.type}".`);
    return renderTemplate(component.templates.wordpress, templateData(block, component), 'html');
  });
  return blocks.join('\n\n') + '\n';
}

function astro(doc, components, site) {
  const imports = new Map();
  const blocks = doc.blocks.map((block) => {
    const component = components.byName[block.type];
    if (!component) throw new Error(`Block ${block.id} has the unknown type "${block.type}".`);
    const data = templateData(block, component);
    const lib = component.siteComponents;
    const provider = lib && Object.keys(lib.imports).find((p) => data[`urlProvider_${p}`]);
    if (provider && site && site.mdx && site.packages.includes(lib.package) && component.templates.astroSite) {
      if (!imports.has(lib.package)) imports.set(lib.package, new Set());
      imports.get(lib.package).add(lib.imports[provider]);
      return renderTemplate(component.templates.astroSite, data, 'mdx');
    }
    return renderTemplate(component.templates.astro, data, 'mdx');
  });
  // A key goes into the frontmatter as written, so it must be a plain name. The title has its own field.
  const badKey = Object.keys(doc.meta || {}).find((key) => !META_KEY.test(key) || key === 'title');
  if (badKey !== undefined) throw new Error(`meta: the key ${JSON.stringify(badKey)} cannot be written as frontmatter. Use a plain name, and set the title on the document.`);
  // JSON scalars, arrays and objects are all valid YAML, so every value is written as JSON.
  const frontmatter = Object.entries({ title: doc.title, ...doc.meta }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  const importLines = [...imports].map(([pkg, names]) => `import { ${[...names].sort().join(', ')} } from '${pkg}';`);
  return ['---', ...frontmatter, '---', '', ...(importLines.length ? [...importLines, ''] : []), blocks.join('\n\n'), ''].join('\n');
}

/**
 * @param {'wordpress'|'astro'} target
 * @param {{components?: object, site?: ReturnType<typeof detectSite>}} [opts]
 * @returns {string} block markup, or a whole MDX file with frontmatter
 */
export function serialize(doc, target, opts = {}) {
  if (!TARGETS.includes(target)) throw new Error(`The target must be one of: ${TARGETS.join(', ')}.`);
  const components = opts.components || loadComponents();
  return target === 'wordpress' ? wordpress(doc, components) : astro(doc, components, opts.site);
}

// --- self-test -----------------------------------------------------------------

function selfTest() {
  const components = loadComponents();
  const failures = [];
  let cases = 0;
  const doc = (blocks, extra = {}) => ({
    version: 1, title: 'Notes', target: null, meta: {}, nextId: blocks.length + 1,
    blocks: blocks.map(([type, fields], i) => ({ id: `b${i + 1}`, type, fields })), ...extra,
  });
  const check = (name, target, blocks, expected, opts = {}) => {
    cases += 1;
    try {
      const out = serialize(doc(blocks, opts.doc), target, { components, site: opts.site });
      const got = target === 'astro' && !opts.whole ? out.slice(out.indexOf('\n---\n') + 5).trim() : out.trim();
      if (got !== expected) failures.push(`${name}:\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(got)}`);
    } catch (err) {
      failures.push(`${name}: threw ${err.message}`);
    }
  };
  const wp = (name, type, fields, expected) => check(`wordpress ${name}`, 'wordpress', [[type, fields]], expected);
  const mdx = (name, type, fields, expected, opts) => check(`astro ${name}`, 'astro', [[type, fields]], expected, opts);

  wp('paragraph', 'paragraph', { text: 'A & B <em>c</em> <a href="https://example.com/?a=1&b=2">d</a>' },
    '<!-- wp:paragraph -->\n<p>A &amp; B <em>c</em> <a href="https://example.com/?a=1&amp;b=2">d</a></p>\n<!-- /wp:paragraph -->');
  wp('heading uses its default level', 'heading', { text: 'Soil' }, '<!-- wp:heading {"level":2} -->\n<h2 class="wp-block-heading">Soil</h2>\n<!-- /wp:heading -->');
  wp('ordered list', 'list', { items: ['One', 'Two'], ordered: true },
    '<!-- wp:list {"ordered":true} -->\n<ol class="wp-block-list"><!-- wp:list-item -->\n<li>One</li>\n<!-- /wp:list-item --><!-- wp:list-item -->\n<li>Two</li>\n<!-- /wp:list-item --></ol>\n<!-- /wp:list -->');
  wp('plain quote with a cite', 'quote', { text: 'Slow.', cite: 'N' },
    '<!-- wp:quote -->\n<blockquote class="wp-block-quote"><!-- wp:paragraph -->\n<p>Slow.</p>\n<!-- /wp:paragraph --><cite>N</cite></blockquote>\n<!-- /wp:quote -->');
  wp('pull quote', 'quote', { text: 'Slow.', style: 'pull' },
    '<!-- wp:pullquote -->\n<figure class="wp-block-pullquote"><blockquote><p>Slow.</p></blockquote></figure>\n<!-- /wp:pullquote -->');
  wp('image with a media ID', 'image', { src: 'https://example.com/a.jpg', alt: 'A "b"', mediaId: 7, caption: 'Cap' },
    '<!-- wp:image {"id":7,"sizeSlug":"full","linkDestination":"none"} -->\n<figure class="wp-block-image size-full"><img src="https://example.com/a.jpg" alt="A &quot;b&quot;" class="wp-image-7"/><figcaption class="wp-element-caption">Cap</figcaption></figure>\n<!-- /wp:image -->');
  wp('decorative image has empty alt', 'image', { src: 'https://example.com/a.jpg', decorative: true },
    '<!-- wp:image {"sizeSlug":"full","linkDestination":"none"} -->\n<figure class="wp-block-image size-full"><img src="https://example.com/a.jpg" alt=""/></figure>\n<!-- /wp:image -->');
  wp('video is a core embed', 'video', { url: 'https://youtu.be/abc--d' },
    '<!-- wp:embed {"url":"https://youtu.be/abc\\u002d\\u002dd","type":"video","providerNameSlug":"youtube","responsive":true} -->\n<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube"><div class="wp-block-embed__wrapper">\nhttps://youtu.be/abc--d\n</div></figure>\n<!-- /wp:embed -->');
  wp('embed has no script tag', 'embed', { url: 'https://x.com/a/status/1' },
    '<!-- wp:embed {"url":"https://x.com/a/status/1","type":"rich","providerNameSlug":"twitter","responsive":true} -->\n<figure class="wp-block-embed is-type-rich is-provider-twitter wp-block-embed-twitter"><div class="wp-block-embed__wrapper">\nhttps://x.com/a/status/1\n</div></figure>\n<!-- /wp:embed -->');
  wp('code is escaped', 'code', { code: 'if (a < b && c) {}' }, '<!-- wp:code -->\n<pre class="wp-block-code"><code>if (a &lt; b &amp;&amp; c) {}</code></pre>\n<!-- /wp:code -->');
  wp('raw html is wrapped', 'html', { html: '<details>x</details>' }, '<!-- wp:html -->\n<details>x</details>\n<!-- /wp:html -->');
  wp('imported block markup passes through', 'html', { html: '<!-- wp:columns -->\n<div class="wp-block-columns"></div>\n<!-- /wp:columns -->' },
    '<!-- wp:columns -->\n<div class="wp-block-columns"></div>\n<!-- /wp:columns -->');
  check('wordpress blocks are separated by a blank line', 'wordpress', [['divider', {}], ['paragraph', { text: 'x' }]],
    '<!-- wp:separator -->\n<hr class="wp-block-separator has-alpha-channel-opacity"/>\n<!-- /wp:separator -->\n\n<!-- wp:paragraph -->\n<p>x</p>\n<!-- /wp:paragraph -->');

  mdx('paragraph escapes MDX and keeps inline marks', 'paragraph', { text: 'Use {braces} & <strong>bold</strong> <a href="https://example.com">l</a>' },
    'Use \\{braces\\} & **bold** [l](https://example.com)');
  mdx('heading level', 'heading', { text: 'Soil', level: 3 }, '### Soil');
  mdx('unordered list', 'list', { items: ['One', '<em>Two</em>'] }, '- One\n- *Two*');
  mdx('ordered list', 'list', { items: ['One', 'Two'], ordered: true }, '1. One\n1. Two');
  mdx('quote with a cite', 'quote', { text: 'Slow.', cite: 'N' }, '> Slow.\n>\n> — N');
  mdx('callout', 'callout', { text: 'Wait.', tone: 'warning' }, '> **Warning:** Wait.');
  mdx('image with caption', 'image', { src: './beds.jpg', alt: 'Beds [raised]', caption: 'Cap' }, '![Beds \\[raised\\]](./beds.jpg)\n\n*Cap*');
  mdx('gallery', 'gallery', { images: [{ src: 'a.jpg', alt: 'A' }, { src: 'b.jpg', decorative: true }] }, '![A](a.jpg)\n![](b.jpg)');
  mdx('video is a plain link by default', 'video', { url: 'https://vimeo.com/1_2' }, '[https://vimeo.com/1\\_2](https://vimeo.com/1_2)');
  mdx('button', 'button', { text: 'Go', url: 'https://example.com/go' }, '[Go](https://example.com/go)');
  mdx('code fence', 'code', { code: 'a < {b}', language: 'js' }, '```js\na < {b}\n```');
  mdx('code holding a fence', 'code', { code: 'a\n```\nb' }, '````\na\n```\nb\n````');
  for (const [name, meta] of [['a meta key that is not a plain name', { 'x: 1\n---\nimport e from "evil"\n': 1 }], ['a meta title', { title: 'Hijack' }]]) {
    cases += 1;
    let message = '';
    try { serialize(doc([], { meta }), 'astro', { components }); } catch (err) { message = err.message; }
    if (!/meta/.test(message)) failures.push(`astro: ${name} is refused: got ${JSON.stringify(message)}`);
  }
  mdx('raw html passes through', 'html', { html: '<Chart data={x} />' }, '<Chart data={x} />');
  const site = { mdx: true, packages: ['astro-embed'], components: [] };
  mdx('video uses the site component when detected', 'video', { url: 'https://youtu.be/abc' },
    '---\ntitle: "Notes"\n---\n\nimport { YouTube } from \'astro-embed\';\n\n<YouTube id={ "https://youtu.be/abc" } />', { site, whole: true });
  mdx('an embed with no site component stays a link', 'embed', { url: 'https://www.instagram.com/p/a/' },
    '[https://www.instagram.com/p/a/](https://www.instagram.com/p/a/)', { site });
  mdx('site components need the MDX integration', 'video', { url: 'https://youtu.be/abc' }, '[https://youtu.be/abc](https://youtu.be/abc)', { site: { ...site, mdx: false } });
  mdx('frontmatter comes from title and meta', 'divider', {}, '---\ntitle: "A: \\"b\\""\npubDate: "2026-01-05"\ntags: ["x","y"]\ndraft: true\n---\n\n---',
    { whole: true, doc: { title: 'A: "b"', meta: { pubDate: '2026-01-05', tags: ['x', 'y'], draft: true } } });

  cases += 1;
  try { serialize(doc([]), 'ghost', { components }); failures.push('unknown target: expected an error'); } catch { /* expected */ }
  cases += 1;
  const missing = Object.values(components.byName).filter((c) => !c.templates.wordpress || !c.templates.astro || !c.templates.preview).map((c) => c.name);
  if (missing.length) failures.push(`components missing a template: ${missing.join(', ')}`);

  // A file that is not JSON must end in an ERROR line and exit code 1, never an uncaught exception.
  const tmp = mkdtempSync(join(tmpdir(), 'cm-serialize-'));
  const say = console.error;
  cases += 1;
  try {
    writeFileSync(join(tmp, 'package.json'), '{bad');
    console.error = () => {};
    let code = 'threw';
    try { code = main(['--detect', tmp]); } catch { /* reported below */ }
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

// --- entry point ---------------------------------------------------------------

/** Runs the command line. Anything thrown by bad input ends as an ERROR line and exit code 1. */
function main(argv) {
  try {
    return run(argv);
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    return 1;
  }
}

function run(argv) {
  if (argv[0] === '--self-test') return selfTest();
  const flag = (name) => flagValue(argv, name);
  if (argv[0] === '--detect' && argv[1]) {
    console.log(JSON.stringify(detectSite(argv[1]), null, 2));
    return 0;
  }
  const path = argv[0];
  if (!path || path.startsWith('-')) {
    console.error('Usage: serialize.mjs <content.json> [--target wordpress|astro] [-o <file>] [--json] [--site <dir>] | --detect <dir> | --self-test');
    return 1;
  }
  try {
    const doc = loadDoc(path);
    const target = flag('--target') ?? doc.target;
    const content = serialize(doc, target, {
      components: loadComponents(flag('--components')),
      site: flag('--site') ? detectSite(flag('--site')) : undefined,
    });
    const out = argv.includes('--json') ? JSON.stringify({ title: doc.title, content, meta: doc.meta || {} }, null, 2) + '\n' : content;
    if (flag('-o')) {
      writeFileSync(flag('-o'), out);
      console.log(`OK    wrote ${flag('-o')} (${target})`);
    } else process.stdout.write(out);
    return 0;
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
