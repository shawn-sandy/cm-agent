---
status: in-progress
type: feature
created: 2026-12-20
---

# Blueprint: Publish to WordPress, Strapi, Contentful and Drupal end to end, and read static-site schemas exactly

## Objective

A person running cm-agent in a project that publishes to WordPress, Strapi, Contentful or Drupal can take a draft from "publish this" to a draft entry in that CMS, and update the same entry on a later run, without hand-writing any API calls. A person running it in an Astro or Hugo project gets a `cms-publish.json` whose fields and types come from the site's own schema rather than from guessing at sample files. Done when: for each of the four CMSes, `publishing-content` creates a draft from the same Markdown draft in a test instance, updates it on a second run, and the entry read back by ID matches the dry run; and on the Astro fixture, `detecting-cms` reports every field with the type and required flag declared in `src/content.config.ts`.

## Context

- This is the first step in turning cm-agent from a publishing helper into a content management agent. The skills already know these CMSes exist (detection signals, transport notes, a REST example spec). But nothing walks a full flow: finding the content model, mapping fields, uploading media, converting the body to the CMS's format, and telling create from update.
- Four connectors, chosen for reach:
  - WordPress, the most-used CMS.
  - Strapi, the most-used open-source headless CMS.
  - Contentful, the enterprise headless standard.
  - Drupal, the other big traditional CMS.
- Static site generators need no connector. Publishing there is a Markdown file plus a git commit, which the `git-commit` transport already does. What is missing is reading their schemas. Today detection takes field lists from sample frontmatter, which misses optional fields and gets types wrong.
- Constraints:
  - The repository is dependency-free: no package.json, no third-party imports, no linter. Everything here is Markdown guidance for the agent, plus fixtures for checking it.
  - A `references/` file must be exactly one level deep from its `SKILL.md`.
- Risks and mitigations:
  - Each CMS stores rich text differently: WordPress HTML, Strapi Markdown or blocks JSON, Contentful Rich Text JSON, Drupal HTML with a text format. The repository cannot ship converters. Mitigation: each connector guide states the target format, the agent converts, and the converted body is shown at dry run.
  - Publishing can make public content. Mitigation: the existing rules stay as they are: draft by default, a dry run, an explicit yes, and a second yes for live (`status: publish`, Strapi `publishedAt`, Contentful's publish action, Drupal `status: true`).
  - No automated test can exercise an agent skill. Mitigation: fixtures plus a written walk-through anyone can re-run, against test instances only, never live sites.

## Decisions

- Per-CMS connectors are reference files inside `publishing-content`, not MCP servers, because that keeps the plugin all skills with nothing to host. An MCP route stays on the list to explore later.
- Each CMS gets one reference file (`wordpress.md`, `strapi.md`, `contentful.md`, `drupal.md`), and all four use the same headings: auth, content model discovery, field mapping, body format, media, create or update, read back, going live. One shape makes them easy to review and to add to.
- WordPress uses the `rest` transport with application passwords (`basic` auth), because it works remotely. `wp post create` (`cli`) stays the on-host fallback that detection already describes.
- Strapi uses `rest` with an API token. It handles both the v4 (`data.attributes`) and v5 (flat entries, `documentId`) response shapes, because both are in wide use.
- Contentful uses the Content Management API over `rest` with a management token rather than the `contentful-management` SDK, so publishing never depends on a package being installed in the user's project.
- Drupal uses the core JSON:API module over `rest`, because it ships with Drupal and needs no contributed module.
- Static-site schema reading goes in a new `detecting-cms/references/static-schemas.md`. It covers Astro (v4 and v5 Zod schemas) and Hugo (archetypes and existing front matter), because those are the two named. Eleventy, Jekyll and the rest are follow-ups.
- Fixtures live at the repository root under `tests/fixtures/`, outside `plugins/`, so they are never installed with the skills. Every CMS uses the same shared Markdown draft.
- Build Team builds this from the approved blueprint: one part per lane, merged in `after:` order. The shared draft is written first, as its own lane, because every connector lane verifies against it (approved change, 2026-12-20).
- Live checks against WordPress, Strapi, Drupal and Contentful run on the developer's machine: the build workspace cannot download those CMSes or reach Contentful. Their acceptance criteria stay unticked until those runs pass (approved 2026-12-20).

## Files

- plugins/cm-agent/skills/publishing-content/references/wordpress.md (new): the WordPress connector guide.
- plugins/cm-agent/skills/publishing-content/references/strapi.md (new): the Strapi connector guide.
- plugins/cm-agent/skills/publishing-content/references/contentful.md (new): the Contentful connector guide.
- plugins/cm-agent/skills/publishing-content/references/drupal.md (new): the Drupal connector guide.
- plugins/cm-agent/skills/publishing-content/references/publish-transports.md (modified): per-CMS paragraphs become pointers to the connector guides.
- plugins/cm-agent/skills/publishing-content/SKILL.md (modified): links the guides, adds a create-or-update check, bumps `metadata.version`.
- tests/fixtures/publish/ (new): the shared draft (with an image, categories or tags, and an excerpt) and one `cms-publish.json` per CMS.
- plugins/cm-agent/skills/detecting-cms/references/static-schemas.md (new): how to read Astro and Hugo schemas and map them to spec field types.
- plugins/cm-agent/skills/detecting-cms/SKILL.md (modified): step 3 reads the schema first when one exists, bumps `metadata.version`.
- plugins/cm-agent/skills/detecting-cms/references/detection-signals.md (modified): the Astro note points to `static-schemas.md`; the Strapi v4 versus v5 and Drupal JSON:API signals are added.
- tests/fixtures/astro-v5/ and tests/fixtures/hugo/ (new): small sample sites.
- plugins/cm-agent/.claude-plugin/plugin.json, .claude-plugin/marketplace.json (through `version.mjs`), CHANGELOG.md, README.md (modified): lead lane only.

## Steps

### Lane: shared-draft (owns: tests/fixtures/publish/draft.md)

1. [x] Write `tests/fixtures/publish/draft.md`: a Markdown post with frontmatter (title, slug, excerpt, categories, tags, a featured image path), headings, a list, a link, an inline image and a code block. Why: moves "creates a draft from the same Markdown draft"; every connector lane verifies against this one draft, so it lands first. Verify: the file exists and its frontmatter parses as YAML.

### Lane: wordpress (owns: plugins/cm-agent/skills/publishing-content/references/wordpress.md, tests/fixtures/publish/wordpress/**; after: shared-draft)

2. [x] Write `references/wordpress.md` with the shared headings, and add `tests/fixtures/publish/wordpress/cms-publish.json`. The guide covers:
   - application passwords and the `WP_URL`, `WP_USER`, `WP_APP_PASSWORD` names
   - post types from `/wp-json/wp/v2/types`
   - category and tag names resolved to IDs, asking before creating a term
   - a featured image uploaded to `/media`
   - the Markdown body converted to HTML
   - an existing post found with `GET /posts?slug=`, so a second run updates it with `POST /posts/{id}`
   - read-back with `?context=edit`

   Why: moves "creates a draft from the same Markdown draft, updates it on a second run" for WordPress. Verify: the fixture spec passes `validate-spec.mjs`, and on a local WordPress (`npx @wordpress/env start`) the skill's dry run, publish, read-back and second-run update all match, ending with one post, not two.

### Lane: strapi (owns: plugins/cm-agent/skills/publishing-content/references/strapi.md, tests/fixtures/publish/strapi/**; after: shared-draft)

3. [x] Write `references/strapi.md` with the shared headings, and add the Strapi fixture spec. The guide covers:
   - an API token (`STRAPI_URL`, `STRAPI_API_TOKEN`)
   - content types from the schema files in `src/api/*/content-types/*/schema.json`, or from `/api/content-type-builder/content-types` when the code is not local
   - the v4 `{ data: { attributes } }` and v5 flat response shapes
   - rich text as Markdown (v4) or blocks JSON (v5 `blocks` fields)
   - uploads through `/api/upload`
   - an existing entry found with `filters[slug][$eq]`, so a second run updates it with `PUT`
   - Draft and Publish (`publishedAt`, or v5 `status=draft`)

   Why: moves the same criterion for Strapi. Verify: the fixture spec passes `validate-spec.mjs`, and on a local Strapi 5 (`npx create-strapi@latest` with the quickstart database) the dry run, publish, read-back and second-run update all match, with the entry still a draft.

### Lane: contentful (owns: plugins/cm-agent/skills/publishing-content/references/contentful.md, tests/fixtures/publish/contentful/**; after: shared-draft)

4. [x] Write `references/contentful.md` with the shared headings, and add the Contentful fixture spec. The guide covers:
   - a management token (`CONTENTFUL_SPACE_ID`, `CONTENTFUL_ENVIRONMENT`, `CONTENTFUL_MANAGEMENT_TOKEN`)
   - content types from `GET /spaces/{space}/environments/{env}/content_types`
   - fields sent per locale (`fields.title["en-US"]`)
   - the Markdown body converted to Rich Text JSON, or kept as Markdown when the field is a Long text field
   - assets created, processed and linked
   - an existing entry found by a slug field query, so a second run updates it with `X-Contentful-Version`
   - publishing as its own, separately confirmed `PUT …/published`

   Why: moves the same criterion for Contentful. Verify: the fixture spec passes `validate-spec.mjs`. Contentful has no local server, so in a free space set aside for testing, the dry run, create, read-back and second-run update all match, with the entry left unpublished.

### Lane: drupal (owns: plugins/cm-agent/skills/publishing-content/references/drupal.md, tests/fixtures/publish/drupal/**; after: shared-draft)

5. [x] Write `references/drupal.md` with the shared headings, and add the Drupal fixture spec. The guide covers:
   - JSON:API enabled with write operations allowed
   - Basic Auth or OAuth (`DRUPAL_URL`, `DRUPAL_USER`, `DRUPAL_PASSWORD` or `DRUPAL_TOKEN`)
   - content types from `/jsonapi` and the `node--<type>` resources
   - `Content-Type: application/vnd.api+json`
   - the body as `{ value, format }` HTML
   - taxonomy terms and media referenced by UUID through `relationships`
   - an existing node found with `filter[field_slug]` or the path alias, so a second run updates it with `PATCH /jsonapi/node/<type>/<uuid>`
   - `status: false` as the draft default

   Why: moves the same criterion for Drupal. Verify: the fixture spec passes `validate-spec.mjs`, and on a local Drupal 11 (DDEV or the official Docker image) the dry run, publish, read-back and second-run update all match, with the node unpublished.

### Lane: publish-flow (owns: plugins/cm-agent/skills/publishing-content/SKILL.md, plugins/cm-agent/skills/publishing-content/references/publish-transports.md; after: wordpress, strapi, contentful, drupal)

6. [x] Wire the four guides into the publishing skill:
   - Link the four guides from `SKILL.md` step 4.
   - Add a create-or-update check to step 3 for every `rest` and `sdk` CMS.
   - Replace the per-CMS paragraphs in `publish-transports.md` with pointers.
   - Bump `metadata.version` to `0.2.0`.

   Why: moves the shared criterion; the skill must reach each guide, and an update needs its own confirmation. Verify: `grep -c "references/\(wordpress\|strapi\|contentful\|drupal\).md" plugins/cm-agent/skills/publishing-content/SKILL.md` prints 4, `publish-transports.md` no longer describes term IDs or Contentful publishing itself, and the SKILL.md body stays under 500 lines.

### Lane: static-schemas (owns: plugins/cm-agent/skills/detecting-cms/**, tests/fixtures/astro-v5/**, tests/fixtures/hugo/**)

7. [x] Write `detecting-cms/references/static-schemas.md`. It covers:
   - where the schema lives: Astro v5 `src/content.config.ts`, v4 `src/content/config.ts`, Hugo `archetypes/`
   - a Zod-to-spec type table: `z.string()` → `string`, `z.coerce.date()` → `date`, `z.boolean()` → `boolean`, `z.array(z.string())` → `array` with `items`, `reference()` → `reference` with `to`, `image()` → `image`, `z.enum([...])` → `enum`
   - that `.optional()` or `.default()` means `required: false`
   - that Hugo fields come from the archetype plus existing front matter, at medium confidence

   Why: moves "reports every field with the type and required flag declared in the schema". Verify: every Zod call used in the Astro fixture appears in the table.
8. [x] Update `detecting-cms/SKILL.md` step 3 to read the schema first and fall back to sample frontmatter only when there is none. Point the Astro note in `detection-signals.md` at `static-schemas.md`, add the Strapi v4 versus v5 and Drupal JSON:API signals, and bump `metadata.version` to `0.2.0`. Why: moves the same criterion; today step 3 calls frontmatter "the real field list", which is wrong when a schema exists. Verify: the SKILL.md body stays under 500 lines and links `references/static-schemas.md` once.
9. [x] Add the `tests/fixtures/astro-v5/` and `tests/fixtures/hugo/` sites. Include one Astro post that leaves out an optional field, and one schema field that no post uses. Why: moves the same criterion; a field no sample uses is exactly what frontmatter inference misses. Verify: running `detecting-cms` in each fixture lists the unused field, marks optional fields `required: false`, and a spec written from the report passes `validate-spec.mjs`.

### Lane: lead (after: shared-draft, wordpress, strapi, contentful, drupal, publish-flow, static-schemas)

10. [x] Run `node scripts/version.mjs cm-agent minor`, add a `CHANGELOG.md` entry under a new version heading, and mention the four connectors and schema reading in the README skill table. Why: moves "ship gates pass"; projects that installed the plugin pick up the change only when its version moves. Verify: all five commands in CLAUDE.md pass, including `node scripts/version.mjs --check-bumped origin/main`.

## Acceptance Criteria

- [ ] On a local WordPress, `publishing-content` turns the shared draft into a draft post with its terms and featured image, and the record read back by ID matches the dry run.
- [ ] The same holds on a local Strapi 5, on a local Drupal 11, and in a Contentful test space, each in that CMS's own body format.
- [ ] Publishing the same draft a second time updates the existing entry after a separate confirmation, and each CMS still has exactly one entry for it.
- [ ] Nothing goes live without the second confirmation: a run that never says yes to live leaves the entry as a draft (WordPress `draft`, Strapi unpublished, Contentful unpublished, Drupal `status: false`).
- [ ] On `tests/fixtures/astro-v5/`, `detecting-cms` reports every field declared in `src/content.config.ts`, including one no post uses, with the declared type and required flag.
- [ ] On `tests/fixtures/hugo/`, `detecting-cms` reports the archetype's fields at medium confidence, and a spec written from either report passes `validate-spec.mjs`.
- [x] Ship gates pass: `claude plugin validate . --strict`, `npx skills add ./ -l`, both `--self-test` runs and `node scripts/version.mjs --check-bumped origin/main` exit 0.

## Verification

1. Start each local CMS: `npx @wordpress/env start`, a quickstart Strapi 5, and Drupal 11 through DDEV with JSON:API writes enabled. Create a free Contentful space for testing. Export each CMS's environment variables as named in its guide.
2. In a session with the plugin installed from this branch, copy `tests/fixtures/publish/draft.md` and one CMS's `cms-publish.json` into a scratch folder and ask "publish this draft". Check that the dry run shows the body in that CMS's format, the media upload, and a draft status. Say yes, then open the entry in that CMS's admin.
3. Edit the draft's title and ask again. The skill should find the existing entry, say it is an update, and ask separately. Confirm there is still one entry.
4. Repeat steps 2 and 3 for each of the four CMSes.
5. In `tests/fixtures/astro-v5/`, ask "what CMS does this project use?" and compare the report's field table with `src/content.config.ts`, line by line. Repeat in `tests/fixtures/hugo/`.
6. From the repository root, run the five gate commands in CLAUDE.md. All exit 0.

## Follow-ups

- Connector guides for Sanity and Payload, using the same headings.
- Explore Adobe Experience Manager (AEM): enterprise auth, the Assets and Sites HTTP APIs, and whether it needs an MCP connector rather than a reference.
- Decide whether any CMS later deserves an MCP server instead of a reference.
- Schema reading for Eleventy, Jekyll and Nuxt Content.
- CHANGELOG catch-up: 0.3.0 and 0.4.0 shipped without changelog sections, and the README still says versions are "0.2.0".

## Answered Questions

- Testing uses local installs and a throwaway Contentful space, never a live site.
- The release is a minor version bump.
- The Drupal guide leads with Basic Auth for local testing and documents OAuth as the production choice.
