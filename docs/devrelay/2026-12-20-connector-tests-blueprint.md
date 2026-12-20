---
status: approved
type: feature
created: 2026-12-20
---

# Blueprint: Prove every CMS connector guide works, with no CMS on the developer's machine

## Objective

A maintainer changing a connector guide learns within minutes, on the pull request itself, whether the requests that guide describes still work. Before a release, a manual or weekly run checks the same flow against real throwaway WordPress, Strapi, Drupal and Contentful instances in the cloud, so nobody installs a CMS locally. Done when: `node tests/connectors/run.mjs --mock` passes for all four CMSes in the `ci.yml` workflow on a pull request, and fails when a guide's dry run and its test adapter disagree; and a manual run of the `connectors-live` workflow creates, finds, updates and reads back the shared draft on real WordPress, Strapi and Drupal instances (and Contentful when its secrets are set), leaving exactly one entry, still a draft, in each.

## Context

- PR #5 shipped four connector guides. Today only the spec fixtures are checked automatically. The guides' requests were proven live only for Strapi 5, by hand. The developer does not want WordPress, Drupal or Strapi installed on his Mac.
- The guides are instructions for an agent, not code. To test them, each CMS gets a small test adapter: plain Node that sends the exact requests its guide describes for the shared draft (`tests/fixtures/publish/draft.md`).
- Two layers:
  - **Mock layer**, on every pull request: a zero-dependency mock server per CMS that accepts only correctly shaped requests (paths, headers, draft status, update rules) and answers like the real API. It is fast and free, but it cannot catch a real CMS changing its API.
  - **Live layer**, manual and weekly: real throwaway instances on GitHub's runners. WordPress runs through WordPress Playground or the official Docker image. Strapi installs from npm. Drupal runs from the official Docker image. Contentful uses a free test space.
- Constraints:
  - The repository is dependency-free: Node 18+ ES modules, built-in `fetch` and `node:http`, no package.json. The live workflow may install CMS software on the runner, but the repo's own test code imports nothing third-party.
  - Converting Markdown to each CMS's body format is the agent's job, and the repo cannot ship a converter. So each adapter sends the converted body taken from its guide's dry run, stored as a fixture.
- Risks and mitigations:
  - *Adapters drift from the guides.* A contract check parses each guide's `## Dry run example` and fails when the adapter's requests differ, after placeholders such as `<id of tag cms>` and `****` are replaced by values the run supplies.
  - *Drupal set-up is the heaviest:* site install, JSON:API writes, Basic Auth, and the `field_slug` field the guide needs. Its live job builds Drupal with Composer and Drush in the runner and gets its own timeout. If it proves too slow, it moves to weekly only.
  - *Secrets.* Contentful's token lives only in GitHub Actions secrets. Its live job is skipped, not failed, when the secrets are absent, including on pull requests from forks.
  - *Nothing ever publishes live.* Every adapter refuses to send a request that would make content public, and each live job asserts the entry is still a draft at the end.

## Decisions

- Test code lives in `tests/connectors/`, outside `plugins/`, so it never installs with the skills.
- One runner (`run.mjs`) with one flow for every CMS: find by slug, create, find again, update, read back, then assert one entry that is still a draft. Each CMS supplies an adapter and a mock that plug into it.
- The converted body for each CMS is a fixture extracted from its guide's dry run (`tests/fixtures/publish/<cms>/body.*`), not generated at test time.
- Mocks run in the existing `validate` job of `ci.yml`. The live layer is a separate `connectors-live.yml` workflow, started by `workflow_dispatch` and a weekly schedule, never by pull requests.
- WordPress's live job uses WordPress Playground (`@wp-playground/cli`) first, because it needs no database container. The official Docker image is the fallback if application passwords do not work there.
- Strapi's live job uses `create-strapi` with the quickstart SQLite database, which was proven to work during PR #5.
- Build Team builds this: one part per lane, in `after:` order.

## Files

- tests/connectors/run.mjs (new): the runner, with `--mock`, `--live`, `--cms <name>` and `--self-test`.
- tests/connectors/lib/flow.mjs, lib/guide-contract.mjs, lib/mock-server.mjs (new): the shared flow, the guide dry-run parser and comparison, and the mock HTTP server base.
- tests/connectors/wordpress/, strapi/, contentful/, drupal/ (new): `adapter.mjs` and `mock.mjs` for each CMS, plus `live-setup.sh` for the three self-hosted ones.
- tests/fixtures/publish/<cms>/body.* (new): the converted body taken from each guide's dry run.
- .github/workflows/connectors-live.yml (new): the live layer.
- .github/workflows/ci.yml, CLAUDE.md, README.md, CHANGELOG.md (modified): lead lane only.

## Steps

### Lane: harness (owns: tests/connectors/run.mjs, tests/connectors/lib/**)

1. Write `lib/mock-server.mjs` (a `node:http` server on a random port that records requests and routes them to handlers), `lib/flow.mjs` (find, create, find, update, read back, assert exactly one draft), and `run.mjs`, which loads `tests/connectors/<cms>/adapter.mjs` and `mock.mjs` by name. Why: moves "`run.mjs --mock` passes for all four CMSes"; every CMS lane plugs into this. Verify: `node tests/connectors/run.mjs --self-test` passes with a built-in dummy CMS. It must cover a flow that succeeds, a flow that leaves two entries (fails) and a flow that ends published (fails).
2. Write `lib/guide-contract.mjs`. It reads a guide's `## Dry run example`, pulls out each request (method, URL, headers, JSON body), and compares it with the adapter's requests for the shared draft after substituting placeholders. Why: moves "fails when a guide's dry run and its test adapter disagree". Verify: its self-test cases pass, including one where a changed header value in the guide text makes the comparison fail with the request and field named.

### Lane: wordpress (owns: tests/connectors/wordpress/**, tests/fixtures/publish/wordpress/body.html; after: harness)

3. Write the WordPress adapter, mock and `body.html` from `references/wordpress.md`. The mock must reject:
   - a create that is not `status: draft`
   - term names where IDs are expected
   - an update that sends `status`
   - a missing `Authorization` header

   Why: moves the mock criterion for WordPress. Verify: `node tests/connectors/run.mjs --mock --cms wordpress` passes and the guide contract matches. Changing the adapter to send `status: publish` makes the run fail.
4. Write `live-setup.sh` to start WordPress Playground, create an application password, and export `WP_URL`, `WP_USER` and `WP_APP_PASSWORD`. Why: moves the live criterion for WordPress. Verify: in GitHub Actions, `run.mjs --live --cms wordpress` passes against it.

### Lane: strapi (owns: tests/connectors/strapi/**, tests/fixtures/publish/strapi/body.json; after: harness)

5. Write the Strapi adapter, mock and `body.json` from `references/strapi.md`. The mock defaults to publishing, as Strapi 5 does, unless the request has `?status=draft`, and it accepts the `Strapi-Response-Format: v4` header. Why: moves the mock criterion for Strapi. Verify: `run.mjs --mock --cms strapi` passes and the contract matches. Dropping `?status=draft` from the adapter makes the run fail because the entry ends up published.
6. Write `live-setup.sh`: `create-strapi` quickstart, a `post` content type matching the fixture spec, an admin account, and a full-access API token, all scripted. Why: moves the live criterion for Strapi. Verify: in GitHub Actions, `run.mjs --live --cms strapi` passes.

### Lane: contentful (owns: tests/connectors/contentful/**, tests/fixtures/publish/contentful/body.json; after: harness)

7. Write the Contentful adapter, mock and `body.json` (Rich Text) from `references/contentful.md`. The mock must reject:
   - an update without `X-Contentful-Version`
   - a wrong `Content-Type` header
   - any `PUT …/published`

   Why: moves the mock criterion for Contentful. Verify: `run.mjs --mock --cms contentful` passes and the contract matches.
8. Add live support that reads `CONTENTFUL_SPACE_ID`, `CONTENTFUL_ENVIRONMENT` and `CONTENTFUL_MANAGEMENT_TOKEN`. It exits as skipped when they are unset, and it deletes the test entry and assets after the read back. Why: moves the live criterion for Contentful. Verify: with no secrets, `run.mjs --live --cms contentful` exits 0 and prints "skipped". With the developer's test-space secrets in GitHub Actions, it passes and leaves no entry behind.

### Lane: drupal (owns: tests/connectors/drupal/**, tests/fixtures/publish/drupal/body.json; after: harness)

9. Write the Drupal adapter, mock and `body.json` from `references/drupal.md`. The mock must reject:
   - a `Content-Type` other than `application/vnd.api+json`
   - a filter on `path.alias` (answered with 400, as Drupal does)
   - a create without `status: false`

   Why: moves the mock criterion for Drupal. Verify: `run.mjs --mock --cms drupal` passes and the contract matches.
10. Write `live-setup.sh`. It installs Drupal 11 with Composer and Drush on the runner with SQLite, enables `jsonapi` with writes allowed and `basic_auth`, adds `field_slug` to `article`, and creates a test user. Why: moves the live criterion for Drupal. Verify: in GitHub Actions, `run.mjs --live --cms drupal` passes within the job's timeout.

### Lane: live-workflow (owns: .github/workflows/connectors-live.yml; after: wordpress, strapi, contentful, drupal)

11. Write `connectors-live.yml` with `workflow_dispatch` and a weekly `schedule`. It runs one job per CMS: it calls that CMS's `live-setup.sh`, then `run.mjs --live --cms <name>`, with a timeout per job. Contentful secrets are read only in the Contentful job. Why: moves "a manual run of the `connectors-live` workflow…" in the objective. Verify: a manual run on the branch passes for WordPress, Strapi and Drupal, and Contentful passes or reports skipped.

### Lane: lead (after: harness, wordpress, strapi, contentful, drupal, live-workflow)

12. Add `node tests/connectors/run.mjs --self-test` and `node tests/connectors/run.mjs --mock` to the `validate` job in `ci.yml`, and to the command list in `CLAUDE.md`. Add a README testing section and a `CHANGELOG.md` entry. If any guide was corrected because its contract failed, run `node scripts/version.mjs cm-agent patch`. Why: moves "ship gates pass" and puts the mock layer on every pull request. Verify: the pull request's `validate` job runs both commands green, and the CLAUDE.md gate commands all exit 0.

## Acceptance Criteria

- [ ] On a pull request, the `validate` job runs `run.mjs --mock` for WordPress, Strapi, Contentful and Drupal, and it passes in under a minute.
- [ ] Changing a request in any guide's dry run without changing its adapter, or the reverse, fails the mock run and names the CMS, the request and the field.
- [ ] Each mock rejects that CMS's known mistakes: WordPress publish on create, Strapi without `?status=draft`, Contentful update without `X-Contentful-Version`, and Drupal's wrong `Content-Type` or `path.alias` filter.
- [ ] A manual run of `connectors-live` passes on real WordPress, Strapi and Drupal instances, each ending with exactly one entry for the shared draft, still a draft.
- [ ] With Contentful secrets set, its live job passes and leaves no entry behind; without them it reports skipped and the workflow still passes.
- [ ] No CMS is installed on the developer's machine at any point.
- [ ] Ship gates pass: `claude plugin validate . --strict`, `npx skills add ./ -l`, both script self-tests, `run.mjs --self-test`, and `node scripts/version.mjs --check-bumped origin/main` exit 0.

## Verification

1. Open a pull request with this work. Check that the `validate` job runs the connector mock tests and passes.
2. On a scratch branch, change the `Authorization` header in the Drupal guide's dry run only. Push it and confirm that `validate` fails and names Drupal, the request and the header. Delete the branch.
3. In GitHub, run `connectors-live` by hand on the branch. Confirm that the WordPress, Strapi and Drupal jobs pass and that their logs end with "1 entry, draft".
4. Add the three Contentful secrets for a free test space, run the workflow again, and confirm that the Contentful job passes and the space has no test entry left.
5. Run the CLAUDE.md gate commands locally, or read them in CI. All exit 0.

## Follow-ups

- Run the live layer automatically on pull requests that touch `publishing-content/references/`, once its run time is known.
- Test the Astro and Hugo schema reading by running `detecting-cms` against the fixtures and diffing with `expected-report.md`. That needs an agent in CI and is a separate piece of work.
- Strapi 4 live coverage.
- Mocks and live jobs for any future connector, such as Sanity or Payload.

## Open Questions

- Should the live layer run weekly as well as on demand? Default: yes, Mondays at 06:00 UTC.
- What should the Contentful secrets be called in GitHub? Default: `CONTENTFUL_SPACE_ID`, `CONTENTFUL_ENVIRONMENT` and `CONTENTFUL_MANAGEMENT_TOKEN`, matching the guide.
- If Drupal's live job takes longer than 15 minutes, should it move to weekly only? Default: yes.
