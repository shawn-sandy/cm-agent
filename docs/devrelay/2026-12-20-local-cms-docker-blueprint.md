---
status: completed
type: feature
created: 2026-12-20
---

# Blueprint: One request starts a local WordPress or Strapi in Docker, ready to publish to

## Objective

A person using cm-agent who wants to try publishing without a real site can ask "set up a local WordPress" (or Strapi). They get a running instance in Docker, an API credential created for them, and a `cms-publish.json` pointing at it, then run `publishing-content` against it straight away. When they are finished, one more request tears it all down. Done when: on a machine with Docker, the new `cma-setup-docker` skill brings up both CMSes from its bundled Compose files, writes the credentials to a git-ignored `.env.local`, writes a `cms-publish.json` that passes `validate-spec.mjs`, and a dry run then a draft publish of `tests/fixtures/publish/draft.md` succeeds against it; and `docker compose down -v` leaves no containers or volumes behind.

## Context

- The four connector guides now exist, but trying one means having a CMS to point it at. Self-hosted CMSes can run in Docker, so one skill can give anyone a disposable target in minutes. It also gives the connector-tests plan one shared source for its live set-up.
- This plan lives in `docs/devrelay/` because the blueprint skill's default records folder is named after the DevRelay plugin, not this repository. It is a naming default, not a link to the devrelay-agent repo.
- Drupal is out of scope here: it is hard to connect to and gets its own plan later (developer's decision, 2026-12-20).
- What exists upstream:
  - WordPress has Docker Official Images (`wordpress`, `wordpress:cli`), with Compose examples on Docker Hub.
  - Strapi publishes no official image. Its docs give a Dockerfile and a Compose file for an existing Strapi 5 project. So the skill creates the project with `create-strapi` and builds the image locally from the docs' Dockerfile, rather than pulling a third-party image.
  - Contentful is hosted only, so the skill cannot run it. It points to a free test space instead.
- Constraints:
  - The repository is dependency-free and ships Markdown plus assets. Compose files and Dockerfiles are assets, and the commands are `docker compose` steps the agent runs.
  - Never pull an unofficial image. Never expose a port beyond `127.0.0.1`. Never print or commit a generated secret.
- Risks and mitigations:
  - *WordPress application passwords normally need HTTPS.* The Compose file sets the local environment type so they work over `http://localhost`. Confirm this against the WordPress docs during the build.
  - *Ports may already be in use.* Each CMS has a default port (WordPress 8080, Strapi 1337) that the user can override, and the skill checks the port is free first.
  - *Leftover data.* Every set-up is a named Compose project with named volumes, and teardown removes them with `-v` after a yes.

## Decisions

- A new skill, `cma-setup-docker` (the developer's name for it, 2026-12-20), rather than a section in `publishing-content`, because setting up infrastructure is a different job with its own trigger words ("set up a local WordPress", "spin up a test CMS"). Adding a skill is a minor version bump.
- One asset folder per CMS (`assets/wordpress/` and `assets/strapi/`), each holding the Compose file, any Dockerfile, and a `bootstrap.sh` that creates the admin user and the API credential.
- Generated values (database password, admin password, API token or application password) are created at random, written only to `.env.local` in the user's project, and named in `cms-publish.json` by env var name. They are never shown in chat. The skill adds `.env.local` to `.gitignore` when it is missing.
- After set-up, the skill hands off to `writing-publish-specs` to write `cms-publish.json`, with `baseUrl` on `localhost`.
- The connector-tests plan's `live-setup.sh` scripts should call these same assets, so set-up logic lives in one place. That is a change to the approved connector-tests blueprint; propose it there once this ships.
- Build Team builds this: one part per lane, in `after:` order.
- Default ports are WordPress 8080 and Strapi 1337, overridable per run. Strapi's project folder is `.cm-agent/strapi/` in the user's project, git-ignored, so it survives restarts (developer's decisions, 2026-12-20).
- The Verify for steps 2, 3 and 4 may be met by running the smoke workflow's own commands against a local Docker daemon. GitHub offers `workflow_dispatch` only for a workflow already on the default branch, so the GitHub run stays as Verification step 1 (developer's decision, 2026-12-20).

## Files

- plugins/cm-agent/skills/cma-setup-docker/SKILL.md (new): the set-up, status and teardown loop.
- plugins/cm-agent/skills/cma-setup-docker/references/wordpress.md and strapi.md (new): per-CMS notes, versions, and checked facts.
- plugins/cm-agent/skills/cma-setup-docker/assets/wordpress/** and assets/strapi/** (new): Compose files, Dockerfile and bootstrap scripts.
- .github/workflows/local-cms-smoke.yml (new): a manual workflow that runs the skill's assets on a GitHub runner.
- CHANGELOG.md, README.md, plugin.json and marketplace.json through `version.mjs` (modified): lead lane only.

## Steps

### Lane: skill-core (owns: plugins/cm-agent/skills/cma-setup-docker/SKILL.md)

1. [x] Write `SKILL.md`. Its loop is:
   1. Check Docker and Compose v2 are present.
   2. Ask which CMS (WordPress or Strapi; for Contentful, explain the free test space, and for Drupal, say it is not supported yet) and confirm the port.
   3. Show the exact commands and what they download, and get a yes.
   4. Bring the instance up and wait for it to be healthy.
   5. Run the CMS's bootstrap and write `.env.local`.
   6. Hand off to `writing-publish-specs`, then suggest a `publishing-content` dry run.
   7. Support "status" (`docker compose ps`) and "tear down" (`docker compose down -v`, after a yes).

   It links each `references/<cms>.md` once and follows the repo's frontmatter shape. Why: moves "brings up both CMSes … and `docker compose down -v` leaves no containers or volumes"; this is the loop the user drives. Verify: `claude plugin validate . --strict` passes, the frontmatter `name` matches the folder, and the body stays under 500 lines.

### Lane: wordpress (owns: plugins/cm-agent/skills/cma-setup-docker/assets/wordpress/**, plugins/cm-agent/skills/cma-setup-docker/references/wordpress.md; after: skill-core)

2. [x] Write the WordPress `compose.yaml` (official `wordpress` plus `mariadb` images, port bound to `127.0.0.1`, local environment type set). Write `bootstrap.sh`, which uses the official `wordpress:cli` image to install the site, create an admin, and create an application password into `.env.local` as `WP_URL`, `WP_USER` and `WP_APP_PASSWORD`. Write `references/wordpress.md`. Why: moves the WordPress part of the objective. Verify: in `local-cms-smoke.yml`, the WordPress job comes up, the bootstrap writes `.env.local`, and an authenticated `GET /wp-json/wp/v2/users/me` returns 200.

### Lane: strapi (owns: plugins/cm-agent/skills/cma-setup-docker/assets/strapi/**, plugins/cm-agent/skills/cma-setup-docker/references/strapi.md; after: skill-core)

3. [x] Write the Strapi assets:
   - `bootstrap.sh` creates a Strapi 5 project with `create-strapi` and SQLite, adds a `post` content type matching the connector fixture spec, builds the image from the Dockerfile in Strapi's Docker docs, then creates the admin and a full-access API token into `.env.local` as `STRAPI_URL` and `STRAPI_API_TOKEN`.
   - `compose.yaml` runs that locally built image.
   - `references/strapi.md`.

   Why: moves the Strapi part of the objective. Verify: in `local-cms-smoke.yml`, the Strapi job comes up and an authenticated `GET /api/posts?status=draft` returns 200.

### Lane: smoke-workflow (owns: .github/workflows/local-cms-smoke.yml; after: wordpress, strapi)

4. [x] Write `local-cms-smoke.yml`, run by `workflow_dispatch`. It has one job per CMS. Each job:
   1. runs the skill's `compose.yaml` and `bootstrap.sh`
   2. writes `cms-publish.json` from the connector fixture with `baseUrl` on `localhost`
   3. validates it
   4. sends the guide's create request for the shared draft, with draft status
   5. reads the entry back as a draft
   6. tears down with `docker compose down -v` and asserts that no containers or volumes for the project remain

   Why: moves "a draft publish … succeeds against it" and the teardown criterion, without needing anyone's machine. Verify: a manual run on the branch passes both jobs.

### Lane: lead (after: skill-core, wordpress, strapi, smoke-workflow)

5. [x] Run `node scripts/version.mjs cm-agent minor`, add a `CHANGELOG.md` entry, and add `cma-setup-docker` to the README skill table and layout tree. Why: moves "ship gates pass". Verify: all five CLAUDE.md gate commands exit 0, and `npx skills add ./ -l` lists the new skill.

## Acceptance Criteria

- [x] Asking for a local WordPress or Strapi brings up a healthy instance, bound to `127.0.0.1` only, from official images or Strapi's documented Dockerfile.
- [x] The skill creates an API credential and writes it only to a git-ignored `.env.local`; nothing secret appears in chat, in `cms-publish.json` or in git.
- [x] The `cms-publish.json` it hands off passes `validate-spec.mjs`, and a draft publish of the shared draft succeeds against both local CMSes.
- [x] Asking for Contentful explains the free test space, and asking for Drupal says it is not supported yet, instead of trying to run either.
- [x] Teardown, after a yes, leaves no containers or volumes for the project.
- [x] Ship gates pass: `claude plugin validate . --strict`, `npx skills add ./ -l`, both script self-tests, and `node scripts/version.mjs --check-bumped origin/main` exit 0.

## Verification

1. In GitHub, run `local-cms-smoke` by hand on the branch. Both jobs pass, each logging a draft created, read back and torn down.
2. On any machine with Docker, in an empty folder, ask Claude "set up a local WordPress for cm-agent". Approve the commands, then check that `.env.local` exists, is in `.gitignore`, and is not shown in chat.
3. Ask "publish this draft" with `tests/fixtures/publish/draft.md`. The dry run shows `localhost`, and the publish creates a draft.
4. Ask "tear down the local WordPress", say yes, and confirm `docker ps -a` and `docker volume ls` show nothing for the project.
5. Run the CLAUDE.md gate commands. All exit 0.

## Follow-ups

- Drupal local set-up as its own plan: site install, JSON:API writes, Basic Auth and `field_slug`, run through `drush`.
- Point the connector-tests plan's `live-setup.sh` scripts at these assets, so CI and local set-up share one source.
- Local set-ups for Payload and Ghost, and for Sanity's Studio, if those connectors are added.
- Seeding sample content, such as categories, tags and an author, so the first publish has terms to link.
- A Podman variant for people without Docker Desktop.

## Open Questions

None. The three questions asked at approval are settled under Decisions.
