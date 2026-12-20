# Build spec: CMS connectors and static-site schemas

Source: the approved blueprint
`docs/devrelay/2026-12-20-wordpress-and-static-schemas-blueprint.md`. Each part
is one lane; the blueprint's steps are the part's tasks. This spec adds what
workers share and does not re-plan anything.

## Locked decisions (from the developer, 2026-12-20)

- Strategy: parallel. `shared-draft` is written first by the coordinator; then
  `wordpress`, `strapi`, `contentful`, `drupal` and `static-schemas` run at once
  on isolated worktrees; then `publish-flow` and `lead` run in sequence in the
  coordinating session.
- Live CMS checks run on the developer's machine. In this workspace each part
  proves itself with the static checks below. The live acceptance criteria stay
  unticked.
- Test instances only, never a live site. Minor version bump. Drupal leads with
  Basic Auth for local testing; OAuth is documented for production.

## Conventions (source: `CLAUDE.md`, existing references)

- Markdown only. Wrap prose at about 80 columns; tables and code may run long.
- A reference over about 60 lines opens with a `## Contents` list, as
  `publish-transports.md` does.
- References are one level deep: a connector guide never links to another
  reference file. It may name `cms-publish.json` fields and the
  `publishing-content` steps.
- Field types are only those in `writing-publish-specs/references/spec-format.md`:
  `string`, `text`, `richtext`, `number`, `boolean`, `date`, `datetime`, `array`,
  `reference`, `image`, `file`. Transports are `git-commit`, `rest`, `sdk`, `cli`.
- No third-party imports and no new scripts. Examples are HTTP requests or
  `fetch` calls in plain JavaScript.
- Each `SKILL.md` keeps its frontmatter shape; only `metadata.version` moves.

## Shared connector guide shape (parts `wordpress`, `strapi`, `contentful`, `drupal`)

Each guide uses these `##` headings, in this order:

1. Contents
2. Auth (env var names, how to create the credential, the header to send)
3. Content model discovery (where types and fields come from)
4. Field mapping (CMS field to spec field type, as a table)
5. Body format (the target format and how to convert Markdown into it)
6. Media (upload, then link by ID)
7. Create or update (find by slug, then create or update; the update needs its
   own confirmation)
8. Read back (the request that proves the write landed)
9. Going live (the separate, separately confirmed step)
10. Dry run example (the exact request for `tests/fixtures/publish/draft.md`,
    credentials masked)
11. Failure modes (a status-to-cause table)

Each guide also states its API version and the date its facts were checked, and
links the official docs it used. Facts come from the official documentation,
read during the build, not from memory.

## Privacy rule

No credential value, token, password or real site URL appears anywhere.
Examples use `example.com`, `localhost` and masked headers
(`Authorization: Bearer ****`). Env var names only.

Check: `grep -rnE "(sk-|ghp_|Bearer [A-Za-z0-9]{12,}|Basic [A-Za-z0-9+/=]{12,})" plugins tests`
prints nothing.

## Parts

| Part | Files it writes | Per-part checks |
| --- | --- | --- |
| shared-draft | `tests/fixtures/publish/draft.md` | Frontmatter parses as YAML |
| wordpress | `publishing-content/references/wordpress.md`, `tests/fixtures/publish/wordpress/cms-publish.json` | Fixture passes `validate-spec.mjs`; all eleven headings present; dry-run example covers the shared draft; privacy grep clean |
| strapi | `publishing-content/references/strapi.md`, `tests/fixtures/publish/strapi/cms-publish.json` | Same as wordpress, plus v4 and v5 shapes both shown |
| contentful | `publishing-content/references/contentful.md`, `tests/fixtures/publish/contentful/cms-publish.json` | Same as wordpress, plus publishing shown as a separate request |
| drupal | `publishing-content/references/drupal.md`, `tests/fixtures/publish/drupal/cms-publish.json` | Same as wordpress, plus `application/vnd.api+json` and `status: false` default |
| static-schemas | `detecting-cms/**`, `tests/fixtures/astro-v5/**`, `tests/fixtures/hugo/**` | Every Zod call in the fixture is in the mapping table; `detecting-cms/SKILL.md` under 500 lines and links `references/static-schemas.md` once; frontmatter intact |
| publish-flow | `publishing-content/SKILL.md`, `publishing-content/references/publish-transports.md` | The blueprint's step 6 grep prints 4; SKILL.md under 500 lines |
| lead | `CHANGELOG.md`, `README.md`, version files through `version.mjs` | Whole-build gates below |

Paths under `publishing-content/` and `detecting-cms/` are relative to
`plugins/cm-agent/skills/`.

## Shared files and owners

- `publishing-content/SKILL.md` and `publish-transports.md`: `publish-flow`.
  Connector parts request changes there; they do not edit them.
- `CHANGELOG.md`, `README.md`, `plugin.json`, `marketplace.json`: `lead`.
- `writing-publish-specs/**`: nobody. If a fixture spec fails validation because
  the validator lacks something, pause and ask; do not change the validator.

## Whole-build checks

- `claude plugin validate . --strict` exits 0.
- `npx skills add ./ -l` lists all six skills.
- `node scripts/version.mjs --self-test` and
  `node plugins/cm-agent/skills/writing-publish-specs/scripts/validate-spec.mjs --self-test`
  pass.
- `node scripts/version.mjs --check-bumped origin/main` exits 0.
- Every fixture `cms-publish.json` passes `validate-spec.mjs`.
- The privacy grep prints nothing.

## Open questions

None.

## Follow-ups

- Live verification of WordPress, Strapi, Drupal and Contentful on the
  developer's machine, as the blueprint's Verification section describes.
- The blueprint's own follow-ups (Sanity, Payload, AEM, more static generators,
  CHANGELOG catch-up for 0.3.0 and 0.4.0).
