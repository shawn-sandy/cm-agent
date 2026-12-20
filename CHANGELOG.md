# Changelog

Notable changes to this marketplace and the plugins in it. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[semantic versioning](https://semver.org/spec/v2.0.0.html).

Plugin versions and the marketplace catalog version move together — see
[Versioning](README.md#versioning).

## [Unreleased]

### Added

- `writing-in-a-saved-voice` skill: drafts and rewrites content from a voice guide
  saved in the project's `voice/` folder, rotating structures. Ships an example
  guide as an asset.
- `voice-guide-interview` skill: walks a user from writers they admire to a
  finished voice guide, using a locked-format template with a rotating
  structure menu.
- CI workflow (`.github/workflows/ci.yml`): validates the marketplace and runs
  every script self-test on pull requests and pushes to `main`.
- `scripts/version.mjs --check-bumped <base-ref>`: fails when a pull request
  edits a plugin without bumping its version, or changes a plugin without
  moving the catalog version. Runs in CI and locally.

### Changed

- **Breaking:** the `cms-publish` plugin is now `cm-agent`, and the marketplace
  is now `cm-agent` rather than `agentic-cms`. Both identifiers changed, so
  reinstall with `/plugin marketplace add shawn-sandy/cm-agent` followed by
  `/plugin install cm-agent@cm-agent`. The plugin directory moved to
  `plugins/cm-agent/`. The `cms-publish.json` spec file is unchanged — it is a
  consumer-project file, not part of the plugin name.
- Repository URLs now point at `shawn-sandy/cm-agent`. The old
  `shawn-sandy/agentic-cms` links only worked through a GitHub redirect.

### Fixed

- `version.mjs` no longer leaves the catalog and plugin versions disagreeing
  when a bump fails partway. Both output files are now built and validated
  before either is written.
- An explicit `X.Y.Z` target no longer assigns itself to the catalog version,
  which could move the catalog backwards. It patches the catalog instead.
- `--check-bumped` now reports a clean, actionable message on a shallow clone
  instead of throwing an uncaught error. It checks `git merge-base`, which
  `git rev-parse` passed on shallow clones.
- Versions must now increase. `--check-bumped` previously reported a downgrade
  such as `0.2.0 -> 0.1.0` as a successful bump, and the bump command accepted
  an explicit target below the current version.

## [0.6.0] — 2026-12-20

### Added

- `composing-content` skill: the author sees a post as a live preview and
  edits it in plain speech by block ID ("put an image above the second
  paragraph", "make b4 a pull quote"). The post lives in one CMS-neutral
  `content.json` document; the preview and every CMS output are generated from
  it.
- Thirteen components as data under `assets/components/`: heading, paragraph,
  list, quote, callout, image, gallery, video, audio, embed, button, divider
  and code. Each manifest holds its fields, the questions to ask, validation,
  and one template per target. Adding a component adds a folder, not code.
- Five zero-dependency scripts, each with `--self-test`: `content-model.mjs`
  (edit operations, IDs that are never reused), `validate-content.mjs`
  (structure, component fields, alt text, allowed hosts, `--target` checks),
  `render-preview.mjs` (one self-contained page with `--highlight` and
  `--diff`), `serialize.mjs` (WordPress block markup and Astro MDX) and
  `import.mjs` (Markdown, MDX or WordPress block markup to `content.json`,
  with anything unrecognised kept as a raw `html` block).
- References for the content model, components, editing by voice, media
  upload, serializers and platforms.
- CI runs the five new self-tests.

### Verification and limitations

- Checked on a local WordPress 7.2: the WordPress output of every component
  opened in the block editor with all 28 blocks valid, and a media upload
  following `references/media.md` returned 201 and was recorded in the block.
- Checked with Astro 5: the MDX output of every component built with
  `@astrojs/mdx`, with and without `astro-embed` components.
- The preview page passed an axe run in light and dark mode except for
  heading order, which depends on the post's own headings.
- Not yet checked: a full spoken session in Claude and in ChatGPT.
- WordPress and Astro are the only targets. Whether an embed renders on a
  WordPress site depends on that site's oEmbed providers.

## [0.5.0] — 2026-12-20

### Added

- Connector guides for WordPress, Strapi, Contentful and Drupal in
  `publishing-content/references/`. Each covers auth, content model discovery,
  field mapping, body format, media, create or update, read back, going live,
  a dry run of a shared test draft, and failure modes, with the API version,
  the date its facts were checked, and links to the official docs.
- `publishing-content` looks an entry up by slug before publishing and confirms
  an update separately; step 4 links the connector guides.
- `detecting-cms` reads a static site's own schema first (Astro v4 and v5 Zod
  schemas, Hugo archetypes) through the new `references/static-schemas.md`,
  and detects Strapi v4 versus v5 and Drupal JSON:API.
- Test fixtures under `tests/fixtures/`: a shared draft, one `cms-publish.json`
  per CMS, and small Astro and Hugo sites with expected reports.

### Changed

- `publish-transports.md` points to the connector guides instead of carrying
  its own WordPress and Contentful notes. Contentful now publishes through its
  HTTP API rather than the SDK.

### Verification and limitations

- Static checks only for WordPress, Contentful and Drupal; their live runs are
  still to do. Strapi 5 was exercised against a local install; Strapi 4 was not.

## [0.2.0] — 2026-08-25

### Added

- `humanize-text` skill in `cms-publish`: detects the documented signs of AI
  writing — stock vocabulary, formulaic structure, promotional tone, formatting
  tells — and rewrites them out, emitting a `HUMANIZE REPORT` of what it found.
  Independent of `cms-publish.json`; runs on any prose.
- `scripts/version.mjs`: moves a plugin's version in lockstep across its
  `plugin.json` and its marketplace entry, which `claude plugin validate
  --strict` requires. Carries a `--self-test`.
- `CHANGELOG.md` and a Versioning section in the README.

### Changed

- The `cms-publish` description and keywords now mention writing and editing, so
  `humanize-text` is discoverable from the marketplace listing.

## [0.1.0] — 2026-08-24

### Added

- Marketplace catalog and the `cms-publish` plugin.
- `detecting-cms`: identifies a project's CMS from dependencies, config files,
  content directories, and environment variable names.
- `writing-publish-specs`: writes and validates `cms-publish.json`, with a
  zero-dependency validator and an eleven-case self-test.
- `publishing-content`: publishes a draft through the spec's transport after a
  required-field check and a dry run.
