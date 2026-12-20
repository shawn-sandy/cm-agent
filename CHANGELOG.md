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

## [0.8.0] — 2026-12-20

### Added

- `cma-setup-docker` skill: starts a disposable local WordPress or Strapi 5 in
  Docker, bound to `127.0.0.1`, creates an API credential in a git-ignored
  `.env.local`, and hands off to `writing-publish-specs`. Also reports status
  and tears the instance down. Ships a Compose file and a `bootstrap.sh` per
  CMS; WordPress runs from Docker Official Images, Strapi from the Dockerfile
  in Strapi's Docker docs.
- Manual workflow (`.github/workflows/local-cms-smoke.yml`): starts each local
  CMS on a runner, publishes the shared draft to it as a draft, reads it back,
  and checks that teardown leaves no containers or volumes.

## [0.7.0] — 2026-12-20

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
- Media stays local until publish: attached files live in `media/` beside
  `content.json`, the preview shows low-res copies from `media/preview/` that
  are never published, links that already work are kept and never uploaded,
  and the upload and URL rewrite happen in the publish step.
- Each component manifest has a per-target `support` entry.
  `validate-content.mjs` warns while composing when a block is not native on
  the target, with `cms-sync.json` `capabilities` taking precedence.
- Hardening from the pre-merge review. Link targets, code spans, code fences
  and frontmatter keys can no longer inject an MDX expression or `import`;
  the preview never reads a file outside the content folder; a template's
  CSS is checked in `url()`, `@import` and `image-set()`; block attributes
  ending in a backslash stay valid JSON; and the importer keeps markup it
  cannot hold as raw `html` and refuses frontmatter it cannot read in full.
- `render-preview.mjs --template <dir>` renders the post in a
  `building-site-templates` template, and `--no-overlay` shows it without ID
  badges or insertion points. Component previews use the template class
  contract.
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
- The blueprint's 2026-12-20 amendments were checked the same way: an
  attached photo stayed in `media/` with a 680px copy in `media/preview/` and
  nothing in the media library; the publish step then uploaded it (201) and
  left an existing site image link unchanged, and the draft opened in the
  block editor with all 12 blocks valid. The templated, reader and neutral
  previews had no overflow at 375px.
- With a site template the preview uses the site's own colours, so axe
  reports what the site would: the fixture template's white-on-accent button
  fails contrast. Without a template the preview passed.
- WordPress and Astro are the only targets. Whether an embed renders on a
  WordPress site depends on that site's oEmbed providers.

## [0.6.1] — 2026-12-20

### Fixed

- `building-site-templates`: the template validator's remote-URL check could
  be bypassed. A font loaded through CSS such as `image-set('https:...')`
  after a malformed `foourl(` got past the font-host allowlist, because the
  check guessed at CSS with regular expressions. It now reads CSS with a
  small dependency-free tokenizer that follows the CSS Syntax spec (comments
  dropped, strings end at their quote or a newline, `url(` only as a whole
  word), and checks every URL in a `url()` or quoted string against the
  allowlist. Carriage returns and form feeds count as newlines, as they do in
  CSS, so they cannot pair quotes differently from a browser. The validator
  self-test now has 36 cases. These fixes were pushed to the branch of #10
  after that PR merged, so they missed the merge.

## [0.6.0] — 2026-12-20

### Added

- `building-site-templates` skill: builds a `cms-template/` folder, once per
  site, that styles the composer's preview like the site's content area
  (colours, type, spacing, links, quotes, image treatment) and never its
  header, navigation or footer. Sources, in order of fidelity: a claude.ai
  Design System artifact, the site's own stylesheets or `theme.json`, the
  `styles` block of `cms-sync.json`, or a live post read in a browser with a
  bundled computed-style script.
- Three zero-dependency scripts, each with a `--self-test` that CI runs:
  `build-template.mjs` (extracted styles or a token map to `cms-template/`),
  `validate-template.mjs` (rejects missing files or tokens, page chrome,
  markup or CSS escapes in the stylesheets, and remote URLs other than the
  allowed font hosts; warns on uncovered
  components and on body text under 4.5:1) and `render-sample.mjs` (one
  self-contained sample page with every composer component).
- Fixtures under `tests/fixtures/templates/`: a website post with page
  chrome, an Astro stylesheet, a Design System `tokens.json`, the templates
  built from each, and a walkthrough script for the skill.

### Changed

- The approved, not-yet-built composer blueprint
  (`docs/devrelay/2026-12-20-visual-content-composer-blueprint.md`) is
  amended: media stays local until publish, working CDN links are kept and
  never uploaded, the Claude artifact preview uses low-res copies that are
  never published, components carry per-target support with compose-time
  warnings, and the preview takes `--template <dir>`.

### Verification and limitations

- The website extraction script, the rendered sample's computed styles and
  its network requests were checked in a browser against the fixture page.
  Inside a claude.ai artifact the sample was checked by eye only, because
  claude.ai pages cannot be scripted.
- The skill walkthrough was run in the building session, not from a fresh
  install of the plugin.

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
