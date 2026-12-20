---
name: bump
description: Releases pending change files - runs scripts/changes.mjs release to bump each plugin once through scripts/version.mjs, write the CHANGELOG.md section, and revalidate. Use when cutting a release or when change files are pending on main.
disable-model-invocation: true
allowed-tools: Bash(node:*) Bash(git:*) Bash(claude:*) Read Grep Glob
---

# Releasing pending changes

Feature branches never bump. Each pull request adds `.changes/<slug>.md`
naming a plugin and a level; this procedure turns every pending file into one
bump and one changelog section.

## 1. Cut a release branch from the latest main

```bash
git fetch origin
git switch -c release/next origin/main
```

## 2. Check the levels before releasing

Read each `.changes/*.md`. The policy, stricter than a default semver reading:

| Change | Level |
| --- | --- |
| A skill was added | **minor** |
| An existing skill was rewritten, renamed, or removed | **major** |
| Wording, a reference file, or a script was fixed | **patch** |

CI checks only that a change file exists, not that its level is right. If a
level looks wrong, say so and stop; fixing it is a change to that file, merged
before the release.

## 3. Release

```bash
node scripts/changes.mjs release
```

It takes the highest level per plugin, runs `scripts/version.mjs` once per
plugin, writes the dated `## [<version>]` section below `## [Unreleased]`, and
deletes the consumed files. It does not commit.

## 4. Verify

```bash
claude plugin validate . --strict
node scripts/changes.mjs --check origin/main
```

The second is the exact CI gate. If it reports an unconsumed change file, one
reached `main` after this branch was cut: do not run `release` again here,
which would bump twice. Recut the branch from `main` and start over.

## 5. Commit and open a pull request

Ask before committing, pushing, or opening the pull request. Merging it to
`main` is what ships. Tags are for humans reading history; ask before pushing
one:

```bash
git tag -a v<version> -m "<plugin> <version>" && git push --tags
```
