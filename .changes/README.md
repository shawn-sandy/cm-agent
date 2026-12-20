# Pending changes

Each pull request that changes anything under `plugins/` or
`.claude-plugin/marketplace.json` adds one file here, `.changes/<slug>.md`.
Feature branches never edit a version or `CHANGELOG.md`.

```markdown
---
cm-agent: minor
---

### Added

- `my-skill` skill: what it does, in one line.
```

The level is `major`, `minor` or `patch`: adding a skill is minor; rewriting,
renaming or removing one is major; wording, reference and script fixes are
patch. `node scripts/changes.mjs release` consumes every file here and writes
the version bump and changelog section. This README stays.
