# Agent CM

Agent skills that figure out which CMS a project publishes to, write a
machine-readable spec for it, and publish content through that spec.

The skills do not assume a CMS. They detect one — Astro content collections,
WordPress, Sanity, Payload, Ghost, Hugo, and others — and record what they find
in a `cms-publish.json` file at the project root. Everything downstream reads
that file instead of re-deriving the CMS every time.

Built to the [Agent Skills specification](https://agentskills.io/specification)
and the
[Claude Code plugin marketplace spec](https://code.claude.com/docs/en/plugin-marketplaces),
so the same skills install through either toolchain.

## Install

### Universal (any agent)

```bash
npx skills install shawn-sandy/cm-agent
```

Installs into whichever coding agents the CLI finds on your machine. Add `-g`
for user-level instead of project-level, and `--all` to skip the prompts.

### Claude Code plugin

```bash
/plugin marketplace add shawn-sandy/cm-agent
```

```bash
/plugin install cm-agent@cm-agent
```

Both routes read the same `skills/` directories. The `skills` CLI discovers them
through `.claude-plugin/marketplace.json`, so there is one copy of every skill
and no duplicated tree to keep in sync.

## The nine skills

The first three form a loop. Each one hands off to the next, and each is useful
on its own.

| Skill                   | Does                                                                        | Produces                                             |
| ----------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| `detecting-cms`         | Inspects dependencies, config files, content directories, and env var names; reads Astro and Hugo schemas | A report: CMS, content locations, transport, auth    |
| `writing-publish-specs` | Turns that report into a spec and validates it                              | `cms-publish.json` at the project root               |
| `publishing-content`    | Maps a draft onto the spec, dry-runs, confirms, publishes; connector guides for WordPress, Strapi, Contentful and Drupal | Published content, plus its URL or ID                |
| `humanize-text`         | Scans a draft for AI writing tells and rewrites them out                    | Humanized text, plus a `HUMANIZE REPORT` of findings |
| `voice-guide-interview` | Guides a user from admired writers to a finished voice guide                | A completed voice guide                              |
| `writing-in-a-saved-voice` | Drafts and rewrites content from a saved voice guide in `voice/`         | A draft that follows the chosen voice guide          |
| `composing-content`     | Shows a post as a live preview the author edits in plain speech, block by block; places images, video and embeds; serializes to WordPress block markup or Astro MDX | `content.json`, a preview page, and the body for `publishing-content` |
| `building-site-templates` | Copies a site's content-area styles (never its header, navigation or footer) from a Design System, its stylesheets or a live post, once per site | `cms-template/`, plus a sample page to approve |
| `cma-setup-docker`      | Starts a disposable local WordPress or Strapi in Docker, with an API credential, and tears it down | A running test CMS, `.env.local`, and a spec pointing at it |

You do not invoke them by name. Ask your agent "what CMS does this project
use?", "publish this draft", or "make this sound less like AI", "help me define my writing voice", "draft this in my voice", or "set up a local WordPress" and the
descriptions route the request.

`composing-content` sits in front of `publishing-content`: ask to "build this
post", "put an image above the second paragraph", or "preview this before
publishing". It keeps the post in a `content.json` block document, uploads
media only after you confirm where it goes, and hands the finished body to
`publishing-content`, which keeps its own dry run and confirmations. Its five
scripts each carry a `--self-test`.

`humanize-text` is independent of the spec — it edits prose and never touches
`cms-publish.json`. Run it on a draft before publishing, or on any text at all.

### The spec

`cms-publish.json` is the contract. Four keys are required:

```json
{
  "cms": "astro-content-collections",
  "transport": { "type": "git-commit", "branch": "main" },
  "contentTypes": [
    {
      "name": "blog",
      "path": "src/content/blog",
      "format": "mdx",
      "fields": [
        { "name": "title", "type": "string", "required": true },
        { "name": "pubDate", "type": "date", "required": true }
      ]
    }
  ]
}
```

Four transports cover the field: `git-commit` for file-based sites, `rest` for
HTTP APIs, `sdk` for first-party clients, `cli` for command-line tools.

`auth.envVars` holds variable **names**, never values — the file is committed.
Full field reference:
[spec-format.md](plugins/cm-agent/skills/writing-publish-specs/references/spec-format.md).

### Validating a spec

Zero dependencies, Node 18+:

```bash
node plugins/cm-agent/skills/writing-publish-specs/scripts/validate-spec.mjs cms-publish.json
```

Exit 0 is valid. Exit 1 prints one line per problem, each naming the exact path
(`contentTypes[0].fields[2].type`). The validator carries its own tests:

```bash
node plugins/cm-agent/skills/writing-publish-specs/scripts/validate-spec.mjs --self-test
```

Eleven cases — one spec that must pass and ten that must be rejected.

## Repository layout

```
cm-agent/
├── CHANGELOG.md
├── .changes/                     # pending change files, one per pull request
├── .github/
│   └── workflows/ci.yml          # validation + change-file guard
├── .claude-plugin/
│   └── marketplace.json          # marketplace catalog
├── scripts/
│   ├── changes.mjs               # change files, release, PR guard
│   └── version.mjs               # lockstep version bumps
└── plugins/
    └── cm-agent/
        ├── .claude-plugin/
        │   └── plugin.json       # plugin manifest
        └── skills/
            ├── detecting-cms/
            │   ├── SKILL.md
            │   └── references/
            │       ├── detection-signals.md
            │       └── static-schemas.md
            ├── writing-publish-specs/
            │   ├── SKILL.md
            │   ├── references/spec-format.md
            │   ├── scripts/validate-spec.mjs
            │   └── assets/publish.spec.example.json
            ├── publishing-content/
            │   ├── SKILL.md
            │   └── references/
            │       ├── publish-transports.md
            │       ├── wordpress.md
            │       ├── strapi.md
            │       ├── contentful.md
            │       └── drupal.md
            ├── humanize-text/
            │   ├── SKILL.md
            │   └── references/ai-writing-signs.md
            └── cma-setup-docker/
                ├── SKILL.md
                ├── references/
                │   ├── wordpress.md
                │   └── strapi.md
                └── assets/
                    ├── wordpress/    # compose.yaml, bootstrap.sh
                    └── strapi/       # compose.yaml, Dockerfile, bootstrap.sh, post type
```

The multi-plugin layout means a second plugin drops in beside `cm-agent`
without moving any existing skill.

## Adding a skill

1. `mkdir -p plugins/cm-agent/skills/<name>` — the directory name must equal
   the `name` in frontmatter.
2. Write `SKILL.md` with `name` and `description` frontmatter. Names are
   lowercase kebab-case, max 64 characters, and cannot contain `claude` or
   `anthropic`.
3. Write the description in third person, covering both what the skill does
   **and** when to use it. This is how the agent decides to load it — it is the
   highest-leverage line in the file.
4. Keep the body under 500 lines. Push detail into `references/`, executables
   into `scripts/`, templates into `assets/`.
5. Keep references one level deep from `SKILL.md`. A reference that points at
   another reference gets partially read.
6. Validate.

## Adding a plugin

1. `mkdir -p plugins/<name>/{.claude-plugin,skills}`
2. Write `plugins/<name>/.claude-plugin/plugin.json`.
3. Add an entry to the `plugins` array in `.claude-plugin/marketplace.json` with
   `"source": "./plugins/<name>"`.
4. Keep the `version` identical in both files — validation fails when they
   drift. Later bumps happen only in a release. See
   [Versioning](#versioning).

## Versioning

Three version numbers, two rules.

| Number  | Lives in                                                                            | Moves when                                                  |
| ------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Plugin  | `plugins/<name>/.claude-plugin/plugin.json` **and** its entry in `marketplace.json` | That plugin changes                                         |
| Catalog | top level of `.claude-plugin/marketplace.json`                                      | Any plugin version changes, or a plugin is added or removed |
| Skill   | `metadata.version` in each `SKILL.md`                                               | That skill changes — independent of the plugin              |

**Rule one:** the two plugin numbers must be identical. They are the same
version recorded twice, and `claude plugin validate . --strict` fails when they
drift. At install time `plugin.json` wins and the marketplace entry is silently
ignored, so drift ships the wrong version quietly.

**Rule two:** [semver](https://semver.org/spec/v2.0.0.html). Adding a skill is a
**minor** bump. Rewriting what an existing skill does, renaming it, or removing
it is **major** — installed agents route on skill descriptions, so changing one
changes behavior for everyone who already has it. Fixing wording, references, or
a script is **patch**.

Skills version on their own because they install individually —
`npx skills add ./ --skill humanize-text` takes one skill without the plugin
around it.

### Recording a change

Feature branches never edit a version or `CHANGELOG.md`. A pull request that
changes anything under `plugins/` or `.claude-plugin/marketplace.json` adds one
new file, `.changes/<slug>.md`:

```markdown
---
cm-agent: minor
---

### Added

- `my-skill` skill: what it does, in one line.
```

The frontmatter names each plugin and its level by rule two above. The body is
Keep a Changelog subsections. Because every pull request adds its own file, two
open pull requests never conflict on a version number or a changelog line.

### Releasing

A release turns every pending change file into one bump and one changelog
section. Run it by hand, on a branch, and merge it through a pull request:

```bash
git switch -c release/next origin/main
node scripts/changes.mjs release
claude plugin validate . --strict
git commit -am "release: cm-agent <version>"
```

`release` takes the highest level named for each plugin, runs
`node scripts/version.mjs <plugin> <level>` once, writes a dated
`## [<version>]` section below `## [Unreleased]`, and deletes the change files
it consumed. `--date YYYY-MM-DD` overrides the date. It does not commit or
push.

If another change file reaches `main` after the release branch was cut, the
release pull request fails its check for leaving that file unconsumed. Do not
run `release` again on that branch, which would bump twice: recut the release
branch from `main` and run it there.

Merging to `main` is what ships, since `/plugin marketplace add` and
`npx skills add` both read the default branch. Until a feature's release
merges, `main` serves its content under the old version number, so release the
same day as the merges it covers. Tags are for humans reading history:

```bash
git tag -a v0.8.0 -m "cm-agent 0.8.0" && git push --tags
```

`version.mjs` does the version write: it reads the current version from
`plugin.json` (the one that wins at install), writes both plugin fields, steps
the catalog, and reads the files back. Both outputs are built in memory first,
so a failed bump leaves neither file changed. Never hand-edit the numbers:
the plugin version is the same string in two files, and one of them shares it
with the catalog version, so a find-and-replace hits the wrong one.

Both scripts carry their own tests:

```bash
node scripts/version.mjs --self-test
node scripts/changes.mjs --self-test
```

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull
request and on pushes to `main`. Two jobs:

**`validate`** — `claude plugin validate . --strict`, then each script's own
self-test. The validator catches malformed JSON, missing required fields, and
version drift between a plugin entry and its `plugin.json`.

**`changes`** — pull requests only. Runs `node scripts/changes.mjs --check`
against the PR base. A pull request that changes anything shipped must add a
valid change file and must not move a version or edit `CHANGELOG.md`. A release
pull request must consume every pending change file, move each version by
exactly the highest level they name, change nothing else shipped, and add the
matching changelog section. Pull requests that touch only docs, CI or scripts
outside `plugins/` need no change file. The job ends by printing how many change
files are pending release on the base. To run it before pushing:

```bash
node scripts/changes.mjs --check origin/main
```

The check is advisory: the `main` ruleset requires no status checks, and
Actions can be blocked, so whoever merges reads it.

CI installs no project dependencies. The self-tests run directly through `node`,
and `claude plugin validate` comes from `npx` and needs no credentials, so the
workflow needs no secrets.

Two known gaps, both worth knowing before you trust a green check:

- Neither `claude plugin validate --strict` nor `npx skills add ./ -l` fails on
  a `SKILL.md` with an empty or missing `name`. Skill frontmatter is not linted
  by anything here.
- The changes job checks that a change file exists, not that its level is
  right. Choosing major over minor is still a judgment call.

## Validating the repository

```bash
claude plugin validate . --strict
```

Checks JSON syntax, required fields, duplicate plugin names, version
consistency, and every `SKILL.md` in the tree.

```bash
npx skills add ./ -l
```

Lists what the universal CLI would install, without installing it. Both should
be run before opening a pull request.

## License

MIT
