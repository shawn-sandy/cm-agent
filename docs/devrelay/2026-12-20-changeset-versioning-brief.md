---
status: approved
type: chore
created: 2026-12-20
revised: 2026-12-20
---

# Implementation brief: changeset-style versioning

**Goal:** Feature branches never edit a version number or `CHANGELOG.md`.
Each pull request adds one new file under `.changes/` that says which plugin
moved, by how much, and what to log. A release step, run on its own branch,
turns the pending files into one version bump and one changelog section. Two
open pull requests then touch disjoint files and cannot conflict on versions.

**Status:** approved 2026-12-20 (revision 2), relayed from the owner. Built
on `claude/silly-bhaskara-15e482`, uncommitted.

**Enforcement is advisory.** The `main` ruleset requires no status checks, and
Actions on this account is often billing-blocked, so a failing or missing
`changes` check does not stop a merge. Whoever merges reads the check.

## Why the current flow conflicts

`version.mjs --check-bumped` makes every pull request that touches `plugins/`
move the version. Two branches cut from the same `main` both compute the same
next version and both add a `## [x.y.z]` section at the same line of
`CHANGELOG.md`. It happened with `shawn-sandy/cm-agent#13` and the local-cms
branch, which both bumped 0.6.1 to 0.7.0; the second had to merge `main` and
re-bump to 0.8.0.

## State of the repository (checked 2026-12-20, after `git fetch`)

- `origin/main` is `dd82cb9`: `shawn-sandy/cm-agent#13` merged, cm-agent and
  the catalog at 0.7.0, `CHANGELOG.md` has `## [0.7.0]`.
- `shawn-sandy/cm-agent#14` (`claude/local-cms-docker-blueprint-84f295`) is
  open, based on 0.7.0, bumps to 0.8.0 with its own `## [0.8.0]` section, and
  reports mergeable with `validate` and `version` green.
- No other open pull request. No worktree edits `scripts/version.mjs` or
  `ci.yml`.
- The `main` ruleset (`detault`) requires a pull request and blocks deletion
  and force-push. It requires no status checks, so renaming the CI job breaks
  no merge rule.

## Scope

### 1. The change file

One Markdown file per pull request at `.changes/<slug>.md`. The slug is any
lowercase kebab name; use the branch's topic, for example
`.changes/cma-setup-docker.md`. Two pull requests only collide if they pick
the same slug, which the add/add conflict makes obvious.

```markdown
---
cm-agent: minor
---

### Added

- `cma-setup-docker` skill: starts a local WordPress or Strapi in Docker
  and writes its `cms-publish.json`.
```

- **Frontmatter:** one or more `<plugin>: <major|minor|patch>` lines. The
  plugin must be a directory under `plugins/` with an entry in
  `marketplace.json`. Explicit `X.Y.Z` versions are not supported in this
  flow.
- **Body:** Keep a Changelog subsections, `### <Category>` then bullets.
  Text before the first `###` is an error. Categories are free text, because
  the existing changelog already uses `### Verification and limitations`.
- The level follows the existing policy: adding a skill is minor; rewriting,
  renaming or removing one is major; wording, reference and script fixes are
  patch. The guard checks that a file exists, not that the level is right;
  the level stays the author's call, as it is today.
- `.changes/README.md` explains the format in ten lines. It also keeps the
  directory in git after a release consumes every other file. Every command
  ignores it.

Parsing is a few lines of string handling: the frontmatter is flat
`key: value`, so no YAML parser is needed and the repo stays dependency-free.

### 2. The release step

A new script, `scripts/changes.mjs`, zero-dependency ES module, Node 18+,
with three entry points:

```bash
node scripts/changes.mjs release [--date YYYY-MM-DD]
node scripts/changes.mjs --check <base-ref>
node scripts/changes.mjs --self-test
```

**One small change to `version.mjs` makes its functions reusable.** Today it
calls `process.exit(...)` at module load, so importing it ends the importer.
Wrap that last statement in a run-as-script guard
(`if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url))`).
Then `changes.mjs` imports `bump`, `semverCmp` and `catalogTarget` instead of
copying them. The command-line behavior of `version.mjs` is unchanged.

`release` does, in order, and writes nothing until steps 1 to 3 pass:

1. Read every `.changes/*.md` except `README.md`, sorted by filename so the
   output is the same on every machine. No files: exit 1, "nothing to
   release".
2. Parse and validate all of them. Any error names the file and stops.
3. Per plugin, take the highest level named across all files
   (major > minor > patch).
4. For each plugin, in name order, run `node scripts/version.mjs <plugin>
   <level>` as a child process. It already does the lockstep write, the
   forward-only check and the read-back, so the write path stays in one
   place.
5. Read the new catalog version from `marketplace.json`. That is the
   changelog heading. With one plugin it equals the plugin version.
6. Build one section, `## [X.Y.Z] — YYYY-MM-DD` (em dash, like the existing
   headings). Merge the bullets under each category across all files, in
   filename order. Categories go in Keep a Changelog order (Added, Changed,
   Deprecated, Removed, Fixed, Security), then any other category in the
   order first seen.
7. Insert the section directly above the first `## [<digit>` heading, so it
   lands below `## [Unreleased]` and above the last release. With no earlier
   release heading, append it.
8. Delete the consumed change files with `fs.unlinkSync`. Leave `README.md`.
9. Print the plugin moves, the catalog version and the files consumed. It
   does not commit, tag or push.

The date defaults to the releaser's local date and can be overridden with
`--date`. The section builder takes the date as an argument, so the
self-tests never depend on the clock or time zone.

**Where it runs: by hand, on a release branch, through a pull request.**
Recommended over a CI job that opens a release pull request, because:

- A pull request opened with the workflow's `GITHUB_TOKEN` does not trigger
  other workflows, so the release pull request would reach `main` with no CI
  run unless a personal token is stored as a secret. Today the workflow needs
  no secrets and only `contents: read`.
- Actions on this account is often billing-blocked. A release that depends on
  a job running would stall with it; a release run by hand does not.
- `main` requires a pull request, so a release must go through one either way.
  By hand it is four commands:

```bash
git switch -c release/next origin/main
node scripts/changes.mjs release
claude plugin validate . --strict
git commit -am "release: cm-agent <version>"   # then open the pull request
```

Known cost, either way: between merging a feature and merging its release,
`main` serves new skill content under the old version number. Installs read
the default branch, so new installs get the content, but an existing install
that checks the version sees nothing to update. Keep that window short by
releasing the same day as the merges it covers. To make an overdue release
visible, `--check` always ends with one line,
`N change file(s) pending release on <base-ref>`, and the `verify` skill
reports that line. No separate command.

### 3. Replacing the PR version guard

`changes.mjs --check <base-ref>` replaces `version.mjs --check-bumped`. It
runs the same `git merge-base` precondition and shallow-clone message
`version.mjs` uses today, then reads the diff `<base-ref>...HEAD` and the
pending change files at the merge base.

**What counts as shipped.** Everything under `plugins/`, and
`.claude-plugin/marketplace.json`, which installers read. For the catalog,
the check compares the base and head JSON with every `version` field blanked:
any other difference (a description, tags, a new or removed plugin entry) is
a shipped change. A version-only difference is judged by the release rules
below.

A pure `checkVerdict()` judges these facts:

| The pull request | Verdict |
| --- | --- |
| Changes nothing shipped and no change file | pass (the docs-only and CI-only escape) |
| Changes something shipped and adds at least one valid change file | pass |
| Changes something shipped and adds no change file | fail: "add `.changes/<slug>.md`" |
| Adds or edits a change file that does not parse | fail, naming the file and the problem |
| Edits a pending change file so it still parses (a wording fix) | pass |
| Moves any version, or edits `CHANGELOG.md`, without the release shape | fail: "feature branches do not bump; add a change file" |
| Deletes a pending change file, changes something shipped, moves no version, adds no change file | pass as a **withdrawal** (reverting an unreleased feature), printing each deleted file by name |
| Deletes a pending change file and changes nothing shipped | fail: "deletes `<file>` but withdraws nothing; restore it or release it" |
| Deletes a pending change file and also adds one | fail: mixed; split the pull request |
| Has the release shape and passes every release rule below | pass |

A withdrawal and an accidental deletion of another branch's pending file look
the same to the guard. Printing the deleted names is the protection: whoever
merges sees which entries leave the next release.

**Release rules.** A pull request has the release shape when it deletes
pending change files and moves versions. It passes only if all of these hold,
each reported on its own line when it fails:

1. **Every pending file is consumed:** the set it deletes equals the set of
   `.changes/*.md` (minus `README.md`) at the merge base, and it adds none.
2. **Exact versions:** read the deleted files at the merge base, take the
   highest level per plugin, and compute the expected versions with the
   imported `bump` and `catalogTarget`, applied in plugin-name order as
   `release` does. Each named plugin's head version in `plugin.json` and in
   its catalog entry, and the head catalog version, must equal the expected
   values. A plugin not named must not move. Because the expected version is
   always above the base, this also rejects every downgrade, which replaces
   the two downgrade cases `--check-bumped` covered.
3. **Nothing else shipped changed:** under `plugins/`, only the named
   plugins' `.claude-plugin/plugin.json` differ, and the catalog differs only
   in version fields.
4. **The changelog has the section:** head `CHANGELOG.md` has a
   `## [<expected catalog version>]` heading that the base does not.

A version move outside the release shape fails. There is no manual escape for
an explicit `X.Y.Z`; because the guard is advisory, a deliberate exception is
merged over a failing check with the reason in the pull request.

`--check-bumped`, `bumpVerdict` and `catalogVerdict` are removed from
`version.mjs`, since under this flow they would fail every feature pull
request. That removes 10 of its 29 self-test cases (the four `bumpVerdict`,
four `catalogVerdict` and two downgrade cases); 19 remain. The downgrade
protection moves to `changes.mjs` release rule 2 and its self-tests.

**CI change**, in `.github/workflows/ci.yml`:

- In the `validate` job, add a step:
  `node scripts/changes.mjs --self-test`.
- Rename the `version` job to `changes` and replace its run line with
  `node scripts/changes.mjs --check "${{ github.event.pull_request.base.sha }}"`.
  Keep `if: github.event_name == 'pull_request'` and `fetch-depth: 0`
  (`--check` still needs `git merge-base` and reads files at the merge base).
  Update the comment that names `--check-bumped`.

### 4. Migration

The new guard only applies to pull requests whose head contains it, because
`pull_request` runs the workflow from the pull request's own merge commit.

1. **Done:** `shawn-sandy/cm-agent#13` merged with 0.7.0.
2. **Recommended: merge `shawn-sandy/cm-agent#14` as it is, before this
   lands.** It is already based on 0.7.0, bumps to 0.8.0, adds its own
   section, and passed the old guard. Nothing else is in flight to conflict
   with it, and converting it would rewrite a reviewed branch. It becomes the
   last hand-bumped release.
3. **Land this work** in its own pull request, rebased on whatever `main` is
   then. It changes nothing shipped, so both the old and the new guard pass
   it with no change file.

If this work lands before #14, convert #14 in place, on its existing branch:
merge `main`; restore both manifests with
`git checkout origin/main -- plugins/cm-agent/.claude-plugin/plugin.json .claude-plugin/marketplace.json`;
move its `## [0.8.0]` section's text out of `CHANGELOG.md` into
`.changes/cma-setup-docker.md` with `cm-agent: minor`; push. Once it merges,
run the release: 0.7.0 to 0.8.0.

### 5. Documentation and repo skills

- **`CLAUDE.md`**
  - Commands: replace the `--check-bumped` line with
    `node scripts/changes.mjs --check origin/main`, add
    `node scripts/changes.mjs --self-test`, and change `# 29 cases` to
    `# 19 cases`.
  - Versioning: open with "Feature branches never edit a version or
    `CHANGELOG.md`; add `.changes/<slug>.md`." Show the file format. Keep the
    three-numbers and semver-policy text. Replace "After any bump, add a
    `CHANGELOG.md` entry" with "the release step writes the changelog".
    `version.mjs` stays documented as what the release calls and what fixes
    drift; drop the explicit-`X.Y.Z` guidance.
  - Releasing: the four release commands above; merging the release pull
    request is what ships. Release the same day as the merges.
  - Gotchas: the "version CI job checks that a version moved" bullet becomes
    "the `changes` job checks that a change file exists, not that its level
    is right, and no status check is required, so it is advisory"; the
    `fetch-depth: 0` bullet names `--check`.
- **`.claude/skills/verify/SKILL.md`:** add
  `node scripts/changes.mjs --self-test` to the run list and numbered notes;
  change `version.mjs` to 19 cases; replace the "If a pull request is open"
  command with `node scripts/changes.mjs --check origin/main`, keep its
  warning that the level is a judgment call, and have the report quote the
  `pending release` line. Update the description's "both script self-tests"
  wording.
- **Also out of date once this lands**, found by grep, and in scope because
  they would tell agents to bump by hand:
  - `.claude/skills/bump/SKILL.md`: becomes the release procedure (run
    `changes.mjs release`, validate, commit, pull request). Its level-choice
    table moves to wherever change files are written.
  - `.claude/skills/add-skill/SKILL.md` step 4: "add a change file with
    `minor`" in place of `version.mjs` plus a changelog entry.
  - `README.md` "Versioning", "Releasing" and "Continuous integration"
    sections, and the layout tree (add `.changes/` and `changes.mjs`).
- **Not changed:** `.claude/hooks/check-manifests.sh` (its drift message still
  correctly points at `version.mjs`), per-skill `metadata.version`, and the
  approved blueprints under `docs/devrelay/` that cite `--check-bumped`; they
  record how earlier builds were done.

## Acceptance checks

### `version.mjs --self-test`

Still passes with 19 cases, and `node scripts/version.mjs cm-agent patch` in a
scratch clone still bumps, proving the run-as-script guard did not stop the
command from running.

### `changes.mjs --self-test`

At least these cases, each of which fails if its rule regresses:

Parsing and release:

1. A valid file parses to its plugin, level and categories.
2. Missing frontmatter is rejected.
3. An unknown level (`minorish`, `1.2.3`) is rejected.
4. A plugin not in the known list is rejected.
5. Text before the first `###` is rejected; an empty body is rejected.
6. Highest level wins: patch + minor gives minor; minor + major gives major.
7. Categories merge across files in Keep a Changelog order, with a
   non-standard category after them.
8. Bullets keep filename order whatever order the files are passed in.
9. The section is inserted below `## [Unreleased]` and above the latest
   `## [0.` heading, and the rest of the file is byte-identical.
10. With no earlier release heading, the section is appended.
11. The heading carries the date passed in, not today's.

`checkVerdict`, ordinary pull requests:

12. Nothing shipped changed, no change file: pass.
13. Plugin file changed, no change file: fail.
14. Plugin file changed, valid change file: pass.
15. Catalog description changed, no change file: fail; catalog change that is
    version-only and not a release: fail.
16. Version moved without the release shape: fail. `CHANGELOG.md` edited
    without the release shape: fail.
17. Pending change file reworded and still valid: pass.
18. Withdrawal (deletes a pending file, plugin file changed, no version
    move): pass, and the output names the deleted file.
19. Deletes a pending file, nothing shipped changed: fail.
20. Deletes one pending file and adds another: fail.

`checkVerdict`, release pull requests:

21. Consumes every pending file, exact versions, only `plugin.json` and the
    catalog versions changed, section present: pass.
22. Leaves one pending file unconsumed: fail.
23. Plugin version one step short of expected (minor pending, patch applied):
    fail. Plugin version past expected: fail.
24. Plugin version below base (a downgrade): fail. Catalog version below
    base: fail.
25. A skill file under `plugins/` also changed: fail.
26. Changelog lacks the `## [<expected>]` heading: fail.
27. The pending-count line reports the number of change files at the base.

### Two-branch dry run

Run in a throwaway clone in the scratchpad, never in a working checkout:

1. On a `main` holding the new script, cut branch A (edits one skill file,
   adds `.changes/a.md` with `cm-agent: minor`) and branch B (edits a
   different file, adds `.changes/b.md` with `cm-agent: patch`), both from the
   same commit.
2. `node scripts/changes.mjs --check main` exits 0 on each.
3. Merge A, then B, into `main` with `git merge --no-ff`. Both exit 0 with no
   conflict. `--check main` from a fresh branch reports 2 pending.
4. Branch C, which hand-bumps with `version.mjs`, fails `--check main` with
   the "do not bump" message.
5. On a release branch, `node scripts/changes.mjs release --date 2026-12-21`
   moves the plugin and catalog one minor step (the higher of the two), writes
   one `## [<version>] — 2026-12-21` section holding both entries, and leaves
   only `.changes/README.md`.
6. `--check main` on the release branch exits 0, and
   `claude plugin validate . --strict` exits 0.
7. Re-running step 5 on a copy where `.changes/b.md` is restored before
   committing fails `--check main` (unconsumed file); one where the plugin
   version is then hand-edited one patch higher fails it (not exact).

The full gate list from `CLAUDE.md` (with the updated commands) passes before
the pull request opens.

## Open questions, with recommended defaults

1. **Release by hand or by a CI job?** Default: by hand on a release branch,
   for the token and billing reasons above. Revisit if the pending count
   starts staying above zero for days.
2. **Merge #14 before or after this lands?** Default: before, as it is, as
   the last hand-bumped release. If after, convert it in place as Migration
   describes.
3. **Should `CHANGELOG.md` edits in feature pull requests be blocked
   outright?** Default: yes, any edit outside a release fails. The cost is
   that a typo fix in an old section fails the advisory check and is merged
   over it with a note.
4. **What happens to the current `## [Unreleased]` section?** It lists items
   (the CI workflow, `--check-bumped`, the `cm-agent` rename) that look like
   they shipped in an earlier release. Default: the release step leaves it
   alone, inserting below it; cleaning it up is a separate decision for the
   owner, not part of this work.
5. **Log repository-tooling changes (this one included)?** Default: no. The
   changelog records what installs; repo tooling is in git history. A change
   file must name a plugin, so it cannot carry them anyway.
6. **Several plugins, or adding a plugin?** Only `cm-agent` exists. With two,
   each `version.mjs` call steps the catalog once, the heading is the final
   catalog version, and release rule 2 applies the same order. Adding a new
   plugin is a catalog change that needs a change file naming an existing
   plugin, and the new plugin's own first version is not handled. Default:
   accept both limits and revisit when a second plugin is planned.
7. **Is the advisory guard enough?** Default: yes. Making `changes` a
   required status check would block every merge whenever Actions is
   billing-blocked. Revisit if billing is fixed.
