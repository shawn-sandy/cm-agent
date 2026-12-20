#!/usr/bin/env node
// Renders the sample page with a template: one self-contained sample-preview.html.
// No dependencies — runs on any Node 18+.
//
// Usage:
//   node render-sample.mjs [path/to/cms-template] [--out sample-preview.html] [--sample assets/sample.html]
//   node render-sample.mjs --self-test
//
// The template is validated first; a template with errors is not rendered.
// Exit 0 = written. Exit 1 = invalid template or unreadable input.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { CONTRACT, validateTemplate, readTemplate, isAllowedUrl, isAllowedFontHref, absoluteUrls, validTemplateFiles } from './validate-template.mjs';
import { buildTemplate } from './build-template.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SAMPLE = join(HERE, '..', 'assets', 'sample.html');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function between(text, start, end) {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  if (a === -1 || b === -1) throw new Error(`Sample page is missing ${start} … ${end}.`);
  return { a, b, inner: text.slice(a + start.length, b) };
}

/**
 * @param {Record<string,string>} files  the template's four files
 * @param {string} sample                the sample page
 * @returns {string} one self-contained HTML page
 */
export function renderSample(files, sample) {
  const { errors } = validateTemplate(files);
  if (errors.length) throw new Error(`Template is invalid:\n  ${errors.join('\n  ')}`);
  const meta = JSON.parse(files['template.json']);
  const fonts = Array.isArray(meta.fonts) ? meta.fonts : [];

  // Fonts: Google Fonts stay stylesheet links; any other web font is named with its fallback.
  const hrefs = [...new Set(fonts.map((f) => f.href).filter(isAllowedFontHref))];
  const links = hrefs.map((h) => `<link rel="stylesheet" href="${esc(h)}">`).join('\n');
  const notes = [];
  for (const f of fonts) {
    if (f.source === 'other') notes.push(`${f.family} is not loaded in this preview; the text is shown in ${f.fallback}.`);
  }
  if (Array.isArray(meta.unstyled) && meta.unstyled.length) {
    notes.push(`No site styles for: ${meta.unstyled.join(', ')}. These use neutral values from the template's tokens.`);
  }
  const notesHtml = notes.length
    ? `<div class="cm-sample-notes" role="note"><p><strong>About this preview</strong></p>${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>`
    : '';

  const page = `/* Sample page only, not part of the template. */
body { margin: 0; padding: 2rem 0; background: var(--cm-background); }
.cm-sample-notes { max-width: var(--cm-content-width); margin: 0 auto 2rem; padding: 0.75rem 1rem;
  border: 1px dashed var(--cm-rule); font: 0.875rem/1.5 system-ui, sans-serif; color: var(--cm-text); }
.cm-sample-notes p { margin: 0.25rem 0; }`;
  const styles = `${links}${links ? '\n' : ''}<style>\n${files['tokens.css']}\n${files['components.css']}\n${page}\n</style>`;

  // Swap the sample's stand-in container for the template's shell, filled with the blocks.
  const blocks = between(sample, '<!-- cm:blocks:start -->', '<!-- cm:blocks:end -->').inner;
  const first = sample.indexOf('<!-- cm:shell:start -->');
  const last = sample.lastIndexOf('<!-- cm:shell:end -->');
  if (first === -1 || last === -1) throw new Error('Sample page is missing <!-- cm:shell:start --> … <!-- cm:shell:end -->.');
  // Replacer functions: a string replacement would expand "$&" and friends inside the CSS.
  const shell = files['shell.html'].replace('<!-- cm:blocks -->', () => blocks.trim());

  let out = sample.slice(0, first) + shell.trim() + sample.slice(last + '<!-- cm:shell:end -->'.length);
  if (!out.includes('<!-- cm:styles -->')) throw new Error('Sample page is missing <!-- cm:styles -->.');
  out = out.replace('<!-- cm:styles -->', () => styles).replace('<!-- cm:notes -->', () => notesHtml);
  return out;
}

/** Every http(s) URL in a page that is not on an allowed font host. */
export function disallowedUrls(html) {
  return absoluteUrls(html, { schemeStrings: false }).filter((u) => !isAllowedUrl(u));
}

// --- self-test -----------------------------------------------------------------

function selfTest() {
  const failures = [];
  const expect = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? `: ${detail}` : ''}`); };
  const sample = readFileSync(DEFAULT_SAMPLE, 'utf8');

  // 1. A valid template renders every contract class, inlined, with no markers left.
  const html = renderSample(validTemplateFiles(), sample);
  for (const cls of CONTRACT) {
    expect(`renders .${cls}`, new RegExp(`class\\s*=\\s*["'][^"']*\\b${cls}\\b`).test(html));
  }
  expect('tokens inlined', html.includes('--cm-text: #767676;'));
  expect('no markers left', !/<!-- cm:/.test(html), (html.match(/<!-- cm:[^>]*-->/g) || []).join(' '));
  expect('one container', (html.match(/class="cm-content"/g) || []).length === 1);

  // 2. The only http URLs are allowed font hosts, and the Google Font is a stylesheet link.
  expect('only font-host URLs', disallowedUrls(html).length === 0, disallowedUrls(html).join(' '));
  expect('google font linked', html.includes('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&amp;display=swap">'));

  // 3. A font that cannot load is named with its fallback; unstyled components are named.
  const built = buildTemplate({
    tokens: { text: '#222222', background: '#ffffff', link: '#0055aa', 'font-body': '"Brand Sans", Arial, sans-serif' },
    unstyled: ['callout'],
  }, { owner: 'client', date: '2026-12-20' });
  const html2 = renderSample(built.files, sample);
  expect('substitution named', html2.includes('Brand Sans is not loaded in this preview; the text is shown in Arial, sans-serif.'));
  expect('unstyled named', html2.includes('No site styles for: callout.'));
  expect('notes sit outside the content', html2.indexOf('cm-sample-notes') < html2.indexOf('class="cm-content"'));

  // 4. "$" patterns in CSS survive, and protocol-relative URLs are caught by the page check.
  const dollar = validTemplateFiles();
  dollar['tokens.css'] = dollar['tokens.css'].replace('Georgia, serif', () => '"A$&B", Georgia, serif');
  const html3 = renderSample(dollar, sample);
  expect('$& kept literally', html3.includes('"A$&B"'));
  expect('protocol-relative caught', disallowedUrls('<img src="//evil.example/x.png">').length === 1);
  expect('data: base64 // not a URL', disallowedUrls('<img src="data:image/png;base64,AA//8A">').length === 0);

  // 5. An invalid template is refused, never rendered.
  const bad = validTemplateFiles();
  bad['components.css'] += '\n.cm-image { background: url(https://tracker.example.com/p.gif); }\n';
  let refused = false;
  try { renderSample(bad, sample); } catch (err) { refused = /no-remote-url/.test(err.message); }
  expect('invalid template refused', refused);

  // 6. A sample without markers fails loudly.
  let threw = false;
  try { renderSample(validTemplateFiles(), '<html><body><p class="cm-paragraph">x</p></body></html>'); } catch { threw = true; }
  expect('sample without markers refused', threw);

  if (failures.length) {
    for (const f of failures) console.error(`FAIL  ${f}`);
    console.error(`\n${failures.length} self-test failure(s).`);
    return 1;
  }
  console.log('OK    self-test passed (6 cases).');
  return 0;
}

// --- entry point ---------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--self-test') process.exit(selfTest());
  let dir = 'cms-template';
  let out = 'sample-preview.html';
  let samplePath = DEFAULT_SAMPLE;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' || argv[i] === '--sample') {
      const v = argv[(i += 1)];
      if (v === undefined || v.startsWith('--')) {
        console.error(`ERROR ${argv[i - 1]} needs a value.`);
        process.exit(1);
      }
      if (argv[i - 1] === '--out') out = v; else samplePath = v;
    } else dir = argv[i];
  }
  if (!existsSync(dir)) {
    console.error(`ERROR No template at ${dir}. Run build-template.mjs first.`);
    process.exit(1);
  }
  try {
    const html = renderSample(readTemplate(dir), readFileSync(samplePath, 'utf8'));
    const bad = disallowedUrls(html);
    if (bad.length) {
      console.error(`ERROR ${out} would load from outside the allowed font hosts: ${bad.join(', ')}`);
      process.exit(1);
    }
    writeFileSync(out, html);
    console.log(`OK    Wrote ${out} from ${dir}.`);
    process.exit(0);
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    process.exit(1);
  }
}
