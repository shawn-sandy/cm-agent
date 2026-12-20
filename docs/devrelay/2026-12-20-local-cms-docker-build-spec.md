# Build spec: local WordPress and Strapi in Docker

Source: the approved blueprint
`docs/devrelay/2026-12-20-local-cms-docker-blueprint.md`. Each part is one
lane; the blueprint's steps are the part's tasks. This spec adds what workers
share and does not re-plan anything.

Status: approved by the developer, 2026-12-20. Frozen; changes go back through the developer.

## Locked decisions (from the developer, 2026-12-20)

- Skill name: `cma-setup-docker`. It replaces `setting-up-local-cms` everywhere
  the blueprint uses it.
- Default ports: WordPress 8080, Strapi 1337, each overridable per run.
- Strapi's project folder is `.cm-agent/strapi/` in the user's project,
  git-ignored.
- Live checks run against a local Docker daemon on the developer's machine, using
  the smoke workflow's own commands. The GitHub run stays unticked.
- Nothing is committed, pushed or merged by this build.

## Strategy

Sequence, with one parallel pair. `skill-core` is written first in the
coordinating session. `wordpress` and `strapi` then run at once as two workers
in this worktree: their `owns:` paths do not overlap, and nothing is committed,
so separate branches would only add a merge. `smoke-workflow` and `lead` follow
in sequence in the coordinating session.

## Conventions (source: `CLAUDE.md`, existing skills)

- Markdown wrapped at about 80 columns; tables and code may run long.
- `SKILL.md` frontmatter is exactly the shape in `CLAUDE.md`: `name` equal to
  the folder, third-person `description` saying what and when, `license: MIT`,
  `metadata.author: shawn-sandy`, `metadata.version: "0.1.0"`, and
  `allowed-tools` as one space-separated string with scoped Bash entries
  (`Bash(docker:*)`, `Bash(bash:*)`, `Bash(node:*)`, `Bash(git:*)`).
- Body under 500 lines. References are one level deep: `references/wordpress.md`
  and `references/strapi.md` never link to another reference file.
- A reference over about 60 lines opens with a `## Contents` list.
- No third-party imports, no `package.json`, no new Node scripts. The only
  executables are `bootstrap.sh` files and Compose files, as assets.
- Shell: `#!/usr/bin/env bash`, `set -euo pipefail`, 2-space indent, never
  `set -x`. YAML: 2-space indent.
- Never hand-edit a version; the lead lane uses `node scripts/version.mjs`.

## Shared contract (every part builds against this)

Paths below are relative to the skill folder
`plugins/cm-agent/skills/cma-setup-docker/`.

| | WordPress | Strapi |
|---|---|---|
| Compose file | `assets/wordpress/compose.yaml` | `assets/strapi/compose.yaml` |
| Bootstrap | `assets/wordpress/bootstrap.sh` | `assets/strapi/bootstrap.sh` |
| Other assets | none | `assets/strapi/Dockerfile`, and the `post` content-type files `bootstrap.sh` copies into the project |
| Compose project name | `cm-agent-wordpress` | `cm-agent-strapi` |
| Port variable and default | `WP_PORT`, 8080 | `STRAPI_PORT`, 1337 |
| Images | official `wordpress`, `mariadb`, `wordpress:cli` | official `node` only, as the base of the docs' Dockerfile and to run `create-strapi` |
| Keys the publish spec names | `WP_URL`, `WP_USER`, `WP_APP_PASSWORD` | `STRAPI_URL`, `STRAPI_API_TOKEN` |
| Other keys in `.env.local` | `WP_PORT`, `WP_DB_PASSWORD`, `WP_ADMIN_PASSWORD` | `STRAPI_PORT`, `STRAPI_ADMIN_EMAIL`, `STRAPI_ADMIN_PASSWORD` |

**`bootstrap.sh` is the one entry point.** It is run from the user's project
root (`bash <skill>/assets/<cms>/bootstrap.sh`) and does, in order: check the
port is free; create any missing secret; write `.env.local`; bring the Compose
project up and wait until it is healthy; create the admin and the API
credential; add the credential to `.env.local`. It finishes with exit 0 and one
line naming the URL and the keys it wrote, never their values. Running it again
on a healthy instance changes nothing and exits 0.

This folds the blueprint's loop steps 4 and 5 into one command, because the
Strapi image has to be built before its Compose project can start. `SKILL.md`
still shows the user both halves before asking for a yes.

**`.env.local` rules.** Location is the current directory unless `ENV_FILE` is
set. Mode `600`. A key that already exists is replaced in place; every other
line is kept. Before writing, the script adds `.env.local` and `.cm-agent/` to
`.gitignore` when a `.gitignore` or a `.git` folder exists and the entry is
missing.

**Compose rules.** Every `ports:` entry is `127.0.0.1:${PORT}:<container>`.
Every volume is a named volume. Every service that others wait on has a
`healthcheck`. No secret has a default in the file: it comes from
`--env-file .env.local`. Image tags are pinned to a major version and recorded
in the part's reference file.

**Status and teardown** (used by `SKILL.md` and the workflow):

```bash
docker compose -p cm-agent-<cms> -f <skill>/assets/<cms>/compose.yaml --env-file .env.local ps
docker compose -p cm-agent-<cms> -f <skill>/assets/<cms>/compose.yaml --env-file .env.local down -v
```

Teardown leaves `.env.local` and `.cm-agent/strapi/` on disk; `SKILL.md` tells
the user so and offers to remove the keys.

**WordPress specifics.** `WP_ENVIRONMENT_TYPE` is `local` so application
passwords work over `http://localhost`; the worker confirms this against the
WordPress docs and cites the page in `references/wordpress.md`. Pretty
permalinks are switched on so `/wp-json/` resolves. `WP_URL` is the site root
(`http://localhost:8080`), as the connector guide expects.

**Strapi specifics.** `create-strapi` runs inside the official `node` image
with the project folder mounted, so the host needs Docker only. The project
uses SQLite, with the database file on a named volume. The `post` content type
matches `tests/fixtures/publish/strapi/cms-publish.json`: `title` (string,
required), `slug` (uid, targetField `title`, required), `excerpt` (text),
`content` (blocks, required), `cover` (single image media), with Draft and
Publish on. `categories` and `tags` are left out: the blueprint lists seeding
terms as a follow-up, and a relation needs a target type. The Dockerfile is the
one in Strapi's Docker docs, with the source URL in a comment and in
`references/strapi.md`.

## Data

There are no derived figures. The only shared data is the two fixture specs
(`tests/fixtures/publish/<cms>/cms-publish.json`) and the shared draft
(`tests/fixtures/publish/draft.md`). The workflow writes `cms-publish.json`
from the fixture, changing only `transport.baseUrl` to the `localhost` address.

## Privacy

Database passwords, admin passwords, the application password and the API
token must never reach chat, a log, `cms-publish.json` or git.

- Secrets come from `openssl rand`, go straight into `.env.local`, and are
  passed to containers by env file, not on a command line.
- Check (per CMS, whole build): after bootstrap, every secret value in
  `.env.local` has zero matches in the captured bootstrap output and in
  `cms-publish.json`; `git check-ignore .env.local` exits 0. In the workflow
  each secret is also registered with `::add-mask::`.

## Parts

| Part | Writes | Tasks | Per-part checks |
|---|---|---|---|
| `skill-core` | `SKILL.md` | Blueprint step 1 | `claude plugin validate . --strict` exits 0; `name` equals the folder; body under 500 lines; each reference linked exactly once |
| `wordpress` | `assets/wordpress/**`, `references/wordpress.md` | Blueprint step 2 | Static: `bash -n bootstrap.sh`; `docker compose config` exits 0; every port bound to `127.0.0.1`. Live: bootstrap exits 0, authenticated `GET /wp-json/wp/v2/users/me` returns 200, privacy check passes |
| `strapi` | `assets/strapi/**`, `references/strapi.md` | Blueprint step 3 | Static: as above. Live: bootstrap exits 0, authenticated `GET /api/posts?status=draft` returns 200, privacy check passes |
| `smoke-workflow` | `.github/workflows/local-cms-smoke.yml` | Blueprint step 4 | Static: the YAML parses and both jobs have the six steps. Live: both jobs pass |
| `lead` | `CHANGELOG.md`, `README.md`, and through `version.mjs` `plugin.json` and `marketplace.json` | Blueprint step 5 | All five `CLAUDE.md` gate commands exit 0; `npx skills add ./ -l` lists `cma-setup-docker` |

Shared files: only the lead lane touches `README.md`, `CHANGELOG.md` and the
manifests. The coordinator alone edits the blueprint and this spec.

## Whole-build checks

The blueprint's six acceptance criteria and five verification steps, unchanged.
A step or criterion is ticked only when its own `Verify` passed and the output
was seen.

## Open questions

None.

## Follow-ups

The blueprint's five, unchanged, plus:

- `categories` and `tags` relations on the Strapi `post` type, with the
  seeding follow-up.
- Run `local-cms-smoke` in GitHub once the workflow is on `main`.
