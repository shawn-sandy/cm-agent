#!/usr/bin/env node
// Moves a plugin's version in lockstep across its plugin.json and its entry in
// the marketplace catalog, then steps the catalog's own version by the same
// amount. Those two plugin versions must match — `claude plugin validate
// --strict` fails when they drift, and plugin.json wins at install time.
//
//   node scripts/version.mjs <plugin> <major|minor|patch|X.Y.Z>
//   node scripts/version.mjs --self-test
//
// Zero dependencies, Node 18+.

import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MARKETPLACE = join(ROOT, '.claude-plugin', 'marketplace.json');
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const pluginManifest = (name) =>
  join(ROOT, 'plugins', name, '.claude-plugin', 'plugin.json');

/** Resolve a step keyword or explicit version against the current version. */
export function bump(current, step) {
  const parsed = SEMVER.exec(current);
  if (!parsed) throw new Error(`current version is not semver: "${current}"`);
  const [major, minor, patch] = parsed.slice(1).map(Number);
  if (step === 'major') return `${major + 1}.0.0`;
  if (step === 'minor') return `${major}.${minor + 1}.0`;
  if (step === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (SEMVER.test(step)) return step;
  throw new Error(`step must be major, minor, patch, or X.Y.Z — got "${step}"`);
}

/** Compare two semver strings: -1 if a < b, 0 if equal, 1 if a > b. */
export function semverCmp(a, b) {
  const pa = SEMVER.exec(a).slice(1).map(Number);
  const pb = SEMVER.exec(b).slice(1).map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * The catalog version to write. A relative step moves the catalog by the same
 * amount. An explicit X.Y.Z names the *plugin's* version, not the catalog's, so
 * assigning it could move the catalog backwards — step it by patch instead.
 */
export function catalogTarget(catalogCurrent, step) {
  return bump(catalogCurrent, SEMVER.test(step) ? 'patch' : step);
}

// plugin.json keeps its keywords array inline, so a JSON.stringify round-trip
// would reflow it. Patch the one version field textually instead, and refuse to
// guess if a future edit adds a second version key.
export function setPluginJsonVersion(text, next) {
  const found = text.match(/"version"\s*:/g) ?? [];
  if (found.length !== 1) {
    throw new Error(
      `expected exactly one "version" key in plugin.json, found ${found.length}`,
    );
  }
  return text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${next}"`);
}

function main(argv) {
  const [name, step] = argv;
  if (!name || !step) {
    console.error('usage: node scripts/version.mjs <plugin> <major|minor|patch|X.Y.Z>');
    return 1;
  }

  const manifestPath = pluginManifest(name);
  let manifestText;
  try {
    manifestText = readFileSync(manifestPath, 'utf8');
  } catch {
    console.error(`no plugin manifest at ${manifestPath}`);
    return 1;
  }

  const catalog = JSON.parse(readFileSync(MARKETPLACE, 'utf8'));
  const entry = catalog.plugins.find((p) => p.name === name);
  if (!entry) {
    console.error(`"${name}" has no entry in .claude-plugin/marketplace.json`);
    return 1;
  }

  // plugin.json is the source of truth: it wins at install time.
  const current = JSON.parse(manifestText).version;
  // Build and validate BOTH output texts before touching the disk. Writing the
  // catalog first and letting setPluginJsonVersion throw afterwards left the two
  // files disagreeing — the exact drift this tool exists to prevent.
  let next, catalogNext, catalogText, manifestNext;
  try {
    next = bump(current, step);
    if (semverCmp(next, current) <= 0) {
      throw new Error(
        `target ${next} does not increase on ${current} — versions must move forward` +
          `\n(edit plugin.json and the marketplace entry by hand for a deliberate rollback)`,
      );
    }
    catalogNext = catalogTarget(catalog.version, step);
    entry.version = next;
    catalog.version = catalogNext;
    catalogText = JSON.stringify(catalog, null, 2) + '\n';
    manifestNext = setPluginJsonVersion(manifestText, next);
  } catch (err) {
    console.error(err.message);
    return 1;
  }

  writeFileSync(MARKETPLACE, catalogText);
  writeFileSync(manifestPath, manifestNext);

  // Read back rather than trusting the writes.
  const wroteManifest = JSON.parse(readFileSync(manifestPath, 'utf8')).version;
  const wroteCatalog = JSON.parse(readFileSync(MARKETPLACE, 'utf8'));
  const wroteEntry = wroteCatalog.plugins.find((p) => p.name === name).version;
  if (wroteManifest !== next || wroteEntry !== next) {
    console.error(
      `write verification failed: plugin.json=${wroteManifest} entry=${wroteEntry} expected=${next}`,
    );
    return 1;
  }

  console.log(`${name}: ${current} -> ${next}`);
  console.log(`marketplace: ${catalogNext}`);
  console.log('');
  console.log('Next: run `claude plugin validate . --strict`');
  return 0;
}

function selfTest() {
  const failures = [];
  const check = (label, actual, expected) => {
    if (actual !== expected) failures.push(`${label}: got ${actual}, expected ${expected}`);
  };
  const throws = (label, fn) => {
    try {
      fn();
      failures.push(`${label}: expected a throw, got none`);
    } catch {
      /* expected */
    }
  };

  check('minor', bump('0.1.0', 'minor'), '0.2.0');
  check('major', bump('0.1.0', 'major'), '1.0.0');
  check('patch', bump('0.1.0', 'patch'), '0.1.1');
  check('major resets', bump('1.4.7', 'major'), '2.0.0');
  check('minor resets patch', bump('1.4.7', 'minor'), '1.5.0');
  check('explicit', bump('0.1.0', '2.3.4'), '2.3.4');
  throws('rejects bad step', () => bump('0.1.0', 'sideways'));
  throws('rejects partial version', () => bump('0.1.0', '2.3'));
  throws('rejects bad current', () => bump('v0.1', 'patch'));

  const sample = '{\n  "name": "x",\n  "version": "0.1.0",\n  "keywords": ["a", "b"]\n}\n';
  const patched = setPluginJsonVersion(sample, '0.2.0');
  check('patches version', /"version": "0\.2\.0"/.test(patched), true);
  check('leaves keywords inline', patched.includes('"keywords": ["a", "b"]'), true);
  throws('refuses two version keys', () =>
    setPluginJsonVersion(sample.replace('"name": "x"', '"version": "9.9.9"'), '0.2.0'),
  );

  check('explicit target patches catalog', catalogTarget('1.4.0', '0.2.0'), '1.4.1');
  check('explicit target never downgrades', catalogTarget('1.4.0', '0.2.0') > '1.4.0', true);
  check('relative step passes through', catalogTarget('1.4.0', 'minor'), '1.5.0');

  check('cmp less', semverCmp('0.1.0', '0.2.0'), -1);
  check('cmp greater', semverCmp('1.0.0', '0.9.9'), 1);
  check('cmp equal', semverCmp('1.2.3', '1.2.3'), 0);
  check('cmp patch precision', semverCmp('1.2.10', '1.2.9'), 1);

  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    console.error(`\n${failures.length} failing case(s)`);
    return 1;
  }
  console.log('19 cases pass');
  return 0;
}

// Run only when executed directly, so scripts/changes.mjs can import the bump
// helpers above without this module exiting its process.
const invokedPath = (() => {
  try {
    return realpathSync(process.argv[1] ?? '');
  } catch {
    return '';
  }
})();
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  process.exit(args[0] === '--self-test' ? selfTest() : main(args));
}
