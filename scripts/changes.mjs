#!/usr/bin/env node
// Changeset-style versioning. Each pull request adds .changes/<slug>.md naming
// a plugin, a bump level and changelog text. A release turns every pending file
// into one version bump (through version.mjs) and one CHANGELOG.md section, so
// feature branches never edit a version and never conflict on one.
//
//   node scripts/changes.mjs release [--date YYYY-MM-DD]
//   node scripts/changes.mjs --check <base-ref>
//   node scripts/changes.mjs --self-test
//
// Zero dependencies, Node 18+.

import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { bump, catalogTarget } from './version.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MARKETPLACE = '.claude-plugin/marketplace.json';
const CHANGELOG = 'CHANGELOG.md';
const LEVELS = ['patch', 'minor', 'major'];
const KEEP_A_CHANGELOG = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];
const RELEASE_HEADING = /^## \[(\d+\.\d+\.\d+)\]/gm;

const manifestPath = (name) => `plugins/${name}/.claude-plugin/plugin.json`;

/** A pending change file: .changes/<slug>.md, never the README. */
export const isChangeFile = (path) =>
  /^\.changes\/[^/]+\.md$/.test(path) && path !== '.changes/README.md';

/**
 * Parse one change file. Throws with a readable reason; the caller prefixes
 * the file name.
 */
export function parseChange(text, knownPlugins) {
  const src = text.replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n?---\n?([\s\S]*)$/.exec(src);
  if (!fm) throw new Error('missing --- frontmatter --- block');
  const plugins = {};
  for (const line of fm[1].split('\n')) {
    if (!line.trim()) continue;
    const m = /^([a-z0-9-]+):\s*(\S+)\s*$/.exec(line);
    if (!m) throw new Error(`frontmatter line is not "<plugin>: <level>": "${line}"`);
    const [, name, level] = m;
    if (!LEVELS.includes(level)) throw new Error(`level must be major, minor or patch — got "${level}"`);
    if (!knownPlugins.includes(name)) throw new Error(`unknown plugin "${name}"`);
    plugins[name] = level;
  }
  if (!Object.keys(plugins).length) throw new Error('frontmatter names no plugin');

  const body = fm[2].trim();
  if (!body) throw new Error('no changelog text after the frontmatter');
  if (!body.startsWith('### ')) throw new Error('text before the first "### <Category>" heading');
  const sections = body
    .split(/^### /m)
    .filter(Boolean)
    .map((chunk) => {
      const nl = chunk.indexOf('\n');
      const category = (nl < 0 ? chunk : chunk.slice(0, nl)).trim();
      const entries = nl < 0 ? '' : chunk.slice(nl + 1).trim();
      if (!category) throw new Error('a "###" heading has no category name');
      if (!entries) throw new Error(`"### ${category}" has no entries`);
      return { category, body: entries };
    });
  return { plugins, sections };
}

/** The highest level named for each plugin across the parsed files. */
export function highestLevels(changes) {
  const out = {};
  for (const { plugins } of changes) {
    for (const [name, level] of Object.entries(plugins)) {
      if (!out[name] || LEVELS.indexOf(level) > LEVELS.indexOf(out[name])) out[name] = level;
    }
  }
  return out;
}

/** One Keep a Changelog section from the parsed files, in the order given. */
export function buildSection(version, date, changes) {
  const byCategory = new Map();
  for (const { sections } of changes) {
    for (const { category, body } of sections) {
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(body);
    }
  }
  const order = [
    ...KEEP_A_CHANGELOG.filter((c) => byCategory.has(c)),
    ...[...byCategory.keys()].filter((c) => !KEEP_A_CHANGELOG.includes(c)),
  ];
  const parts = [`## [${version}] — ${date}`];
  for (const c of order) parts.push(`### ${c}`, byCategory.get(c).join('\n'));
  return parts.join('\n\n');
}

/** Put a section above the latest release heading, or at the end. */
export function insertSection(changelog, section) {
  const at = changelog.search(/^## \[\d/m);
  if (at < 0) return `${changelog.trimEnd()}\n\n${section}\n`;
  return `${changelog.slice(0, at)}${section}\n\n${changelog.slice(at)}`;
}

/**
 * Versions a release must produce: each named plugin bumped by its level, and
 * the catalog stepped once per plugin, in name order, as release() does.
 */
export function expectedVersions(base, levels) {
  const plugins = {};
  let catalog = base.catalog;
  for (const name of Object.keys(levels).sort()) {
    plugins[name] = bump(base.plugins[name], levels[name]);
    catalog = catalogTarget(catalog, levels[name]);
  }
  return { plugins, catalog };
}

/**
 * Whether any recorded version differs between two revisions. A plugin that
 * did not exist at the base is new, not moved: its first version is allowed.
 */
export function versionsMoved(base, head) {
  if (base.catalog !== head.catalog) return true;
  return Object.entries(head.plugins).some(
    ([n, v]) => base.plugins[n] && (base.plugins[n].manifest !== v.manifest || base.plugins[n].entry !== v.entry),
  );
}

export const pendingLine = (n, ref) => `${n} change file(s) pending release on ${ref}`;

/**
 * Judge a pull request from facts gathered out of git. Pure, so every rule is
 * covered by the self-test.
 */
export function checkVerdict(f) {
  const lines = [];
  const fail = (msg) => lines.push(`FAIL ${msg}`);
  const ok = (msg) => lines.push(`ok   ${msg}`);
  const shipped = f.pluginPaths.length > 0 || f.catalogShipped;
  for (const e of f.errors) fail(e);

  if (f.deleted.length && f.versionsMoved) {
    // Release shape.
    if (f.added.length) fail(`a release must not add change files: ${f.added.join(', ')}`);
    const unconsumed = f.pending.filter((p) => !f.deleted.includes(p));
    if (unconsumed.length) {
      fail(
        `release leaves pending change files: ${unconsumed.join(', ')}` +
          ' — recut the release branch from main and run release again',
      );
    }
    if (f.expected) {
      for (const [name, base] of Object.entries(f.base.plugins)) {
        const want = f.expected.plugins[name] ?? base.manifest;
        const got = f.head.plugins[name];
        if (!got) continue;
        if (got.manifest !== want) fail(`${name}: plugin.json is ${got.manifest}, expected ${want}`);
        if (got.entry !== want) fail(`${name}: marketplace entry is ${got.entry}, expected ${want}`);
      }
      if (f.head.catalog !== f.expected.catalog) {
        fail(`catalog is ${f.head.catalog}, expected ${f.expected.catalog}`);
      }
      const allowed = Object.keys(f.expected.plugins).map(manifestPath);
      const extra = f.pluginPaths.filter((p) => !allowed.includes(p));
      extra.push(...f.manifestShipped);
      if (extra.length) fail(`a release changes only versions, but also changes: ${extra.join(', ')}`);
      if (!f.newHeadings.includes(f.expected.catalog)) {
        fail(`CHANGELOG.md has no new "## [${f.expected.catalog}]" section`);
      }
    }
    if (f.catalogShipped) fail('a release changes only versions, but the catalog changed too');
    if (!lines.some((l) => l.startsWith('FAIL'))) ok(`release of ${f.deleted.length} change file(s)`);
  } else if (f.deleted.length) {
    if (f.added.length) {
      fail(`deletes ${f.deleted.join(', ')} and adds ${f.added.join(', ')} — split the pull request`);
    } else if (!shipped) {
      for (const d of f.deleted) fail(`deletes ${d} but withdraws nothing; restore it or release it`);
    } else {
      for (const d of f.deleted) ok(`withdraws ${d} from the next release`);
    }
    if (f.changelogTouched) fail('feature branches do not edit CHANGELOG.md; add a change file');
  } else {
    if (f.versionsMoved || f.changelogTouched) {
      fail('feature branches do not bump versions or edit CHANGELOG.md; add a change file');
    }
    if (shipped && !f.added.length) {
      fail('changes shipped files with no change file — add .changes/<slug>.md');
    } else if (f.added.length) {
      ok(`change file(s): ${f.added.join(', ')}`);
    } else {
      ok('nothing shipped changed; no change file needed');
    }
  }
  return { ok: !lines.some((l) => l.startsWith('FAIL')), lines };
}

// --- git and filesystem -----------------------------------------------------

const git = (...args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const show = (rev, path) => {
  try {
    return git('show', `${rev}:${path}`);
  } catch {
    return null;
  }
};
const changeFilesAt = (rev) =>
  git('ls-tree', '--name-only', rev, '.changes/').split('\n').filter(isChangeFile).sort();

/** Plugin and catalog versions recorded at a revision. */
function versionsAt(rev) {
  const catalog = JSON.parse(show(rev, MARKETPLACE));
  const plugins = {};
  for (const entry of catalog.plugins) {
    const manifest = show(rev, manifestPath(entry.name));
    plugins[entry.name] = {
      manifest: manifest ? JSON.parse(manifest).version : null,
      entry: entry.version,
    };
  }
  return { catalog: catalog.version, plugins, names: catalog.plugins.map((p) => p.name) };
}

/** A manifest with every version blanked, to spot shipped non-version edits. */
function shape(text) {
  if (text === null) return null;
  const c = JSON.parse(text);
  delete c.version;
  for (const p of c.plugins ?? []) delete p.version;
  return JSON.stringify(c);
}

function check(baseRef) {
  if (!baseRef) {
    console.error('usage: node scripts/changes.mjs --check <base-ref>');
    return 1;
  }
  let mb;
  try {
    mb = git('merge-base', baseRef, 'HEAD').trim();
  } catch {
    console.error(
      `cannot compare against "${baseRef}" — unknown ref, or the clone is too shallow to reach it.` +
        `\nIn CI, actions/checkout needs fetch-depth: 0.`,
    );
    return 1;
  }

  const diff = git('diff', '--name-status', '--no-renames', mb, 'HEAD')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const paths = (status) => diff.filter(([s, p]) => s.startsWith(status) && isChangeFile(p)).map(([, p]) => p);
  const added = paths('A');
  const deleted = paths('D');
  const modified = paths('M');

  const base = versionsAt(mb);
  const head = versionsAt('HEAD');
  const errors = [];
  for (const p of [...added, ...modified]) {
    try {
      parseChange(show('HEAD', p), head.names);
    } catch (err) {
      errors.push(`${p}: ${err.message}`);
    }
  }

  let expected = null;
  if (deleted.length) {
    try {
      const parsed = deleted.map((p) => {
        try {
          return parseChange(show(mb, p), base.names);
        } catch (err) {
          throw new Error(`${p} (at the merge base): ${err.message}`);
        }
      });
      const baseVersions = {
        catalog: base.catalog,
        plugins: Object.fromEntries(Object.entries(base.plugins).map(([n, v]) => [n, v.manifest])),
      };
      expected = expectedVersions(baseVersions, highestLevels(parsed));
    } catch (err) {
      errors.push(err.message);
    }
  }

  const headings = (text) => [...(text ?? '').matchAll(RELEASE_HEADING)].map((m) => m[1]);
  const baseHeadings = headings(show(mb, CHANGELOG));

  const pluginPaths = diff.map(([, p]) => p).filter((p) => p.startsWith('plugins/'));
  const { ok, lines } = checkVerdict({
    pluginPaths,
    catalogShipped: shape(show(mb, MARKETPLACE)) !== shape(show('HEAD', MARKETPLACE)),
    manifestShipped: pluginPaths.filter(
      (p) => /^plugins\/[^/]+\/\.claude-plugin\/plugin\.json$/.test(p) && shape(show(mb, p)) !== shape(show('HEAD', p)),
    ),
    added,
    deleted,
    pending: changeFilesAt(mb),
    errors,
    versionsMoved: versionsMoved(base, head),
    changelogTouched: diff.some(([, p]) => p === CHANGELOG),
    base,
    head,
    expected,
    newHeadings: headings(show('HEAD', CHANGELOG)).filter((h) => !baseHeadings.includes(h)),
  });
  for (const line of lines) console.log(line);
  console.log(pendingLine(changeFilesAt(baseRef).length, baseRef));
  return ok ? 0 : 1;
}

function localDate() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function release(argv) {
  let date = localDate();
  const di = argv.indexOf('--date');
  if (di >= 0) {
    date = argv[di + 1];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) {
      console.error('--date takes YYYY-MM-DD');
      return 1;
    }
  }

  const dir = join(ROOT, '.changes');
  const files = existsSync(dir)
    ? readdirSync(dir)
        .map((f) => `.changes/${f}`)
        .filter(isChangeFile)
        .sort()
    : [];
  if (!files.length) {
    console.error('nothing to release: no pending .changes/*.md files');
    return 1;
  }

  const catalog = JSON.parse(readFileSync(join(ROOT, MARKETPLACE), 'utf8'));
  const known = catalog.plugins.map((p) => p.name).filter((n) => existsSync(join(ROOT, 'plugins', n)));
  const parsed = [];
  const errors = [];
  for (const f of files) {
    try {
      parsed.push(parseChange(readFileSync(join(ROOT, f), 'utf8'), known));
    } catch (err) {
      errors.push(`${f}: ${err.message}`);
    }
  }
  if (errors.length) {
    for (const e of errors) console.error(e);
    return 1;
  }

  const levels = highestLevels(parsed);
  for (const name of Object.keys(levels).sort()) {
    try {
      execFileSync(process.execPath, [join(ROOT, 'scripts', 'version.mjs'), name, levels[name]], {
        cwd: ROOT,
        stdio: 'inherit',
      });
    } catch {
      console.error(`version.mjs failed for ${name}; nothing else was written`);
      return 1;
    }
  }

  const version = JSON.parse(readFileSync(join(ROOT, MARKETPLACE), 'utf8')).version;
  const logPath = join(ROOT, CHANGELOG);
  writeFileSync(logPath, insertSection(readFileSync(logPath, 'utf8'), buildSection(version, date, parsed)));
  for (const f of files) unlinkSync(join(ROOT, f));

  console.log('');
  console.log(`CHANGELOG.md: added ## [${version}] — ${date}`);
  console.log(`consumed: ${files.join(', ')}`);
  console.log('Next: run `claude plugin validate . --strict`, commit on a release branch, open a pull request');
  return 0;
}

function selfTest() {
  const failures = [];
  let cases = 0;
  const check = (label, actual, expected) => {
    cases++;
    if (actual !== expected) failures.push(`${label}: got ${actual}, expected ${expected}`);
  };
  const throws = (label, fn) => {
    cases++;
    try {
      fn();
      failures.push(`${label}: expected a throw, got none`);
    } catch {
      /* expected */
    }
  };
  const run = (label, fn) => {
    try {
      fn();
    } catch (err) {
      cases++;
      failures.push(`${label}: threw ${err.message}`);
    }
  };
  const known = ['cm-agent'];
  const file = (fm, body) => `---\n${fm}\n---\n\n${body}\n`;

  run('parsing', () => {
    // 1. A valid file parses.
    const ok = parseChange(file('cm-agent: minor', '### Added\n\n- a skill'), known);
    check('parses level', ok.plugins['cm-agent'], 'minor');
    check('parses category', ok.sections[0].category, 'Added');
    check('parses entry', ok.sections[0].body, '- a skill');
    // 2-5. Rejections.
    throws('missing frontmatter', () => parseChange('### Added\n\n- x\n', known));
    throws('unknown level', () => parseChange(file('cm-agent: minorish', '### Added\n\n- x'), known));
    throws('explicit version level', () => parseChange(file('cm-agent: 1.2.3', '### Added\n\n- x'), known));
    throws('unknown plugin', () => parseChange(file('other: minor', '### Added\n\n- x'), known));
    throws('text before first heading', () => parseChange(file('cm-agent: patch', 'intro\n\n### Fixed\n\n- x'), known));
    throws('empty body', () => parseChange(file('cm-agent: patch', ''), known));
    throws('empty frontmatter', () => parseChange('---\n---\n\n### Fixed\n\n- x\n', known));
  });

  run('highest level', () => {
    // 6.
    const p = { plugins: { 'cm-agent': 'patch' }, sections: [] };
    const mi = { plugins: { 'cm-agent': 'minor' }, sections: [] };
    const ma = { plugins: { 'cm-agent': 'major' }, sections: [] };
    check('patch + minor', highestLevels([p, mi])['cm-agent'], 'minor');
    check('minor + major', highestLevels([ma, mi])['cm-agent'], 'major');
  });

  run('section building', () => {
    // 7. Categories in Keep a Changelog order, non-standard ones after.
    const a = parseChange(file('cm-agent: patch', '### Notes\n\n- n\n\n### Fixed\n\n- f1'), known);
    const b = parseChange(file('cm-agent: minor', '### Fixed\n\n- f2\n\n### Added\n\n- a'), known);
    const section = buildSection('0.8.0', '2026-12-21', [a, b]);
    check(
      'merged section',
      section,
      '## [0.8.0] — 2026-12-21\n\n### Added\n\n- a\n\n### Fixed\n\n- f1\n- f2\n\n### Notes\n\n- n',
    );
    // 8. Bullets keep the order of the list passed in (callers sort by filename).
    check('entry order', buildSection('0.8.0', '2026-12-21', [b, a]).indexOf('- f2') <
      buildSection('0.8.0', '2026-12-21', [b, a]).indexOf('- f1'), true);
    // 11. The date passed in is used.
    check('date passed in', section.startsWith('## [0.8.0] — 2026-12-21\n'), true);

    // 9. Inserted below Unreleased, above the latest release; rest untouched.
    const log = '# Changelog\n\n## [Unreleased]\n\n- old\n\n## [0.7.0] — 2026-12-20\n\n- x\n';
    const out = insertSection(log, '## [0.8.0] — 2026-12-21\n\n### Added\n\n- a');
    const at = log.indexOf('## [0.7.0]');
    check('prefix unchanged', out.slice(0, at), log.slice(0, at));
    check('suffix unchanged', out.endsWith(log.slice(at)), true);
    check('new section sits above 0.7.0', out.indexOf('## [0.8.0]') < out.indexOf('## [0.7.0]'), true);
    check('new section sits below Unreleased', out.indexOf('## [Unreleased]') < out.indexOf('## [0.8.0]'), true);
    // 10. No earlier release: appended.
    const fresh = insertSection('# Changelog\n\n## [Unreleased]\n', '## [0.1.0] — 2026-12-21\n\n### Added\n\n- a');
    check('appended', fresh, '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] — 2026-12-21\n\n### Added\n\n- a\n');
  });

  run('expected versions', () => {
    const base = { plugins: { 'cm-agent': '0.7.0' }, catalog: '0.7.0' };
    const want = expectedVersions(base, { 'cm-agent': 'minor' });
    check('expected plugin', want.plugins['cm-agent'], '0.8.0');
    check('expected catalog', want.catalog, '0.8.0');
  });

  run('check verdict', () => {
    // A baseline ordinary pull request; each case overrides what it tests.
    const facts = (o = {}) => ({
      pluginPaths: [],
      catalogShipped: false,
      added: [],
      deleted: [],
      pending: [],
      errors: [],
      versionsMoved: false,
      changelogTouched: false,
      base: { plugins: { 'cm-agent': { manifest: '0.7.0', entry: '0.7.0' } }, catalog: '0.7.0' },
      head: { plugins: { 'cm-agent': { manifest: '0.7.0', entry: '0.7.0' } }, catalog: '0.7.0' },
      expected: null,
      newHeadings: [],
      manifestShipped: [],
      ...o,
    });
    const v = (o) => checkVerdict(facts(o));
    const skill = ['plugins/cm-agent/skills/x/SKILL.md'];
    const manifest = ['plugins/cm-agent/.claude-plugin/plugin.json'];

    // 12-20. Ordinary pull requests.
    check('nothing shipped, no change file', v({}).ok, true);
    check('plugin changed, no change file', v({ pluginPaths: skill }).ok, false);
    check('plugin changed, change file', v({ pluginPaths: skill, added: ['.changes/a.md'] }).ok, true);
    check('catalog description, no change file', v({ catalogShipped: true }).ok, false);
    check('version-only catalog move, not a release', v({ versionsMoved: true }).ok, false);
    check('version moved with change file', v({ pluginPaths: manifest, added: ['.changes/a.md'], versionsMoved: true }).ok, false);
    check('changelog edited', v({ pluginPaths: skill, added: ['.changes/a.md'], changelogTouched: true }).ok, false);
    check('unparseable change file', v({ added: ['.changes/a.md'], errors: ['.changes/a.md: bad'] }).ok, false);
    check('reworded pending file', v({ pending: ['.changes/a.md'] }).ok, true);
    const withdrawal = v({ pluginPaths: skill, deleted: ['.changes/a.md'], pending: ['.changes/a.md'] });
    check('withdrawal passes', withdrawal.ok, true);
    check('withdrawal names the file', withdrawal.lines.some((l) => l.includes('.changes/a.md')), true);
    check('deletion with nothing shipped', v({ deleted: ['.changes/a.md'], pending: ['.changes/a.md'] }).ok, false);
    check(
      'deletes one, adds another',
      v({ pluginPaths: skill, deleted: ['.changes/a.md'], added: ['.changes/b.md'], pending: ['.changes/a.md'] }).ok,
      false,
    );

    // 21-26. Release pull requests.
    const release = (o = {}) =>
      v({
        pluginPaths: manifest,
        deleted: ['.changes/a.md', '.changes/b.md'],
        pending: ['.changes/a.md', '.changes/b.md'],
        versionsMoved: true,
        changelogTouched: true,
        head: { plugins: { 'cm-agent': { manifest: '0.8.0', entry: '0.8.0' } }, catalog: '0.8.0' },
        expected: { plugins: { 'cm-agent': '0.8.0' }, catalog: '0.8.0' },
        newHeadings: ['0.8.0'],
        ...o,
      });
    const at = (m, e, c) => ({ plugins: { 'cm-agent': { manifest: m, entry: e } }, catalog: c });
    check('clean release', release().ok, true);
    check('unconsumed pending file', release({ deleted: ['.changes/a.md'] }).ok, false);
    check(
      'unconsumed message says recut',
      release({ deleted: ['.changes/a.md'] }).lines.some((l) => /recut/.test(l)),
      true,
    );
    check('release adds a change file', release({ added: ['.changes/c.md'] }).ok, false);
    check('one step short', release({ head: at('0.7.1', '0.7.1', '0.7.1') }).ok, false);
    check('past expected', release({ head: at('0.9.0', '0.9.0', '0.9.0') }).ok, false);
    check('plugin downgrade', release({ head: at('0.6.0', '0.6.0', '0.8.0') }).ok, false);
    check('catalog downgrade', release({ head: at('0.8.0', '0.8.0', '0.6.0') }).ok, false);
    check('entry drifts from plugin.json', release({ head: at('0.8.0', '0.7.0', '0.8.0') }).ok, false);
    check('release also changes a skill', release({ pluginPaths: [...manifest, ...skill] }).ok, false);
    check('release changes catalog text', release({ catalogShipped: true }).ok, false);
    check('release changes plugin.json beyond its version', release({ manifestShipped: manifest }).ok, false);
    check(
      'plugin.json description change needs a change file',
      v({ pluginPaths: manifest, manifestShipped: manifest }).ok,
      false,
    );
    check('changelog lacks the heading', release({ newHeadings: [] }).ok, false);
  });

  run('versions moved', () => {
    const at = (m, e, c, extra = {}) => ({
      plugins: { 'cm-agent': { manifest: m, entry: e }, ...extra },
      catalog: c,
    });
    const base = at('0.7.0', '0.7.0', '0.7.0');
    check('unchanged', versionsMoved(base, at('0.7.0', '0.7.0', '0.7.0')), false);
    check('plugin.json moved', versionsMoved(base, at('0.8.0', '0.7.0', '0.7.0')), true);
    check('entry moved', versionsMoved(base, at('0.7.0', '0.8.0', '0.7.0')), true);
    check('catalog moved', versionsMoved(base, at('0.7.0', '0.7.0', '0.8.0')), true);
    check(
      'new plugin at its first version is not a move',
      versionsMoved(base, at('0.7.0', '0.7.0', '0.7.0', { newp: { manifest: '0.1.0', entry: '0.1.0' } })),
      false,
    );
  });

  run('pending line', () => {
    // 27.
    check('pending count', pendingLine(2, 'origin/main'), '2 change file(s) pending release on origin/main');
  });

  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    console.error(`\n${failures.length} failing case(s)`);
    return 1;
  }
  console.log(`changes.mjs: ${cases} cases pass`);
  return 0;
}

const invokedPath = (() => {
  try {
    return realpathSync(process.argv[1] ?? '');
  } catch {
    return '';
  }
})();
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  process.exit(
    args[0] === '--self-test'
      ? selfTest()
      : args[0] === '--check'
        ? check(args[1])
        : args[0] === 'release'
          ? release(args.slice(1))
          : (console.error('usage: node scripts/changes.mjs release [--date YYYY-MM-DD] | --check <base-ref> | --self-test'), 1),
  );
}
