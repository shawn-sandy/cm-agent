---
status: in-progress
type: feature
created: 2026-12-20
---

# Blueprint: Compose in the site's own look, publish nothing until it is ready

## Objective

A blog author composing a post with cm-agent sees it styled like the content
area of the site it will publish to: the same colours, type, spacing, links,
quotes and image treatment. The post stays entirely local until the author
says publish. Done when: pointing the new `building-site-templates` skill at
the fixture website page writes a `cms-template/` folder that passes
`validate-template.mjs`. Its sample render shows every composer component
using the page's article styles and none of its header, navigation or footer,
and it loads nothing from the network except an allowed font host.

## Context

- **Why now:** the composer blueprint
  (`2026-12-20-visual-content-composer-blueprint.md`) is approved but not
  built. Its preview uses a neutral palette, and it lists "match the site's
  design system" as a follow-up. Exploration on 2026-12-20 promoted that
  follow-up. It also found that the composer's media plan conflicts with two
  rules agreed since:
  - Nothing touches the CMS until publish.
  - A Claude artifact cannot load remote images. Its content security
    policy allows only `data:` and `blob:` image URIs, plus the artifact's
    own files.
- **What gets copied:** only the content area. That means body text,
  headings, links, lists, quotes, callouts, buttons, code, captions, images
  and the content width. The header, navigation, footer, logos and site
  images are never copied. This keeps the preview honest about what the
  author controls, and keeps the skill from reproducing someone else's site.
- **Artifact limits that shape the template** (checked against the artifact
  server's pages guide on 2026-12-20):
  - A stylesheet from another host must be inlined.
  - Fonts load only from fonts.googleapis.com and fonts.gstatic.com,
    cdnjs.cloudflare.com, cdn.jsdelivr.net/npm and unpkg.com, or as
    `data:` URIs.
  - Images must ship as the artifact's own files: JPEG, PNG, GIF or WebP.
  - A local `preview.html` in ChatGPT or another agent has none of these
    limits, so the same files work there unchanged.
- **Template sources, in order of fidelity:**
  1. A claude.ai Design System artifact. This account offers the Design
     System type, which holds tokens, the type scale and components.
  2. The site's own stylesheets or tokens in a local repo: CSS, `DESIGN.md`,
     `theme.json`, a Tailwind config.
  3. On WordPress, the `styles` block of `cms-sync.json`.
  4. A live page, read with a browser for its computed article styles. A
     plain fetch returns raw CSS, not what actually renders.
- **Depends on:**
  - The composer blueprint, which this one amends in step 1 before it is
    built.
  - The CMS sync brief (`2026-12-20-cms-sync-brief.md`, approved, on branch
    `claude/affectionate-kirch-d2aeb7`), which defines `cms-sync.json`. This
    blueprint only reads that file when it exists. It never needs it.
- **Risks and mitigations:**
  - *Licensed brand fonts that cannot load in an artifact:* `template.json`
    records each font with a fallback stack, and the sample page names the
    substitution.
  - *A site whose own body text fails contrast:* the validator measures it
    and warns. It does not refuse, because the template must match the site.
  - *Copying a site the author does not own:* the skill asks once whose site
    it is and records the answer in `template.json`. What to copy is the
    user's call, and the skill does not refuse. It does tell the user that
    the artifact server may refuse a page that imitates a real organization,
    and that a local preview file has no such limit.
  - *Styles scoped to deep selectors that do not map to composer components:*
    the extractor maps by element role (paragraph, `h2`, `blockquote`,
    `figure`). It reports any component it could not style, so the template
    falls back to neutral values for that component and says so.

## Decisions

- `building-site-templates` is its own skill, run once per site. Every post
  reuses its output, so templating never runs per post.
- The output is a `cms-template/` folder beside `cms-publish.json`:
  - `tokens.css`: CSS custom properties
  - `components.css`: one rule set per composer component class
  - `shell.html`: a bare content container, no page chrome
  - `template.json`: source, date, fonts and fallbacks, ownership answer,
    unstyled components

  The folder is plain files, so the composer and a human can both read it.
- Composer components style against a fixed class contract (`.cm-content`,
  `.cm-paragraph`, `.cm-quote` and so on), defined once in this skill's
  `references/template-format.md`. A template targets the contract, not the
  composer's internals.
- The template affects the preview only. Serializers never emit its CSS,
  because the live theme styles the published post.
- Website extraction uses a browser's computed styles of the article element,
  run as a small script from `references/from-website.md`. The skill does not
  parse the site's raw CSS.
- Media stays local until publish (amends the composer):
  - A file the author attaches goes into `media/` beside `content.json`.
  - An image link that already works from the site, such as a CDN, is kept
    as the published URL and never uploaded.
  - For the Claude artifact preview only, the agent saves a low-res copy
    (at most the template's content width, WebP or JPEG) in
    `media/preview/`. That copy is never published.
  - Upload and URL rewriting happen only in the publish step.
  - The low-res copy is made with macOS `sips` or an installed `magick`,
    whichever is present. With neither, the agent keeps a full-size copy and
    warns once. No dependency is added.
- `cms-template/` is committed with the project, beside `cms-publish.json`,
  since it holds no secrets and teammates should compose in the same look.
- Whose site it is stays the user's decision: the skill asks, records the
  answer and never refuses.
- Each component manifest gains a per-target support entry (`native`,
  `fallback-<how>` or `unsupported`), merged with `cms-sync.json`
  `capabilities` when present (amends the composer). The validator warns
  while the author composes, not at publish.
- First targets stay WordPress and Astro.
- Zero dependencies, Node 18+, `--self-test` on every script, `SKILL.md`
  under 500 lines with references one level deep, and adding a skill is a
  minor bump.
- This record lives in `docs/devrelay/`, like the other blueprints in this
  repo, rather than in the global `plansDirectory` (`docs/plans`).

## Files

- docs/devrelay/2026-12-20-visual-content-composer-blueprint.md (modified):
  media, CDN, low-res preview copies, the capability table and the template
  hook.
- plugins/cm-agent/skills/building-site-templates/SKILL.md (new): the loop:
  pick a source, extract, write `cms-template/`, render the sample, approve.
- plugins/cm-agent/skills/building-site-templates/references/template-format.md
  (new): the folder, the class contract and `template.json`.
- plugins/cm-agent/skills/building-site-templates/references/from-design-system.md
  (new): reading a claude.ai Design System artifact.
- plugins/cm-agent/skills/building-site-templates/references/from-stylesheets.md
  (new): local CSS, `theme.json`, Tailwind, `DESIGN.md`, `cms-sync.json`
  styles.
- plugins/cm-agent/skills/building-site-templates/references/from-website.md
  (new): the computed-style script and how to run it in a browser.
- plugins/cm-agent/skills/building-site-templates/scripts/build-template.mjs
  (new): extracted style JSON → `cms-template/`, with `--self-test`.
- plugins/cm-agent/skills/building-site-templates/scripts/validate-template.mjs
  (new): contract, scope, remote-URL and contrast checks, with `--self-test`.
- plugins/cm-agent/skills/building-site-templates/scripts/render-sample.mjs
  (new): renders `assets/sample.html` with a template, with `--self-test`.
- plugins/cm-agent/skills/building-site-templates/assets/sample.html (new):
  one of every composer component, marked up with the class contract.
- tests/fixtures/templates/** (new): a website page with chrome, an Astro
  stylesheet, a Design System token export, and the expected templates.
- .github/workflows/ci.yml, plugin.json and marketplace.json (through
  `version.mjs`), CHANGELOG.md, README.md (modified): lead lane only.

## Steps

### Lane: composer-amend (owns: docs/devrelay/2026-12-20-visual-content-composer-blueprint.md)

1. [x] Amend the composer blueprint as an approved change:
   - Rewrite its media decision and lane: files local in `media/` until
     publish; site-working links (CDN) kept and never uploaded; low-res
     preview-only copies in `media/preview/` for the artifact; upload and URL
     rewrite only at publish.
   - Add a per-target `support` entry to the component manifest format, and a
     validator warning when a block's component is not `native` for the
     target (merged with `cms-sync.json` `capabilities` when present).
   - Make the preview renderer take `--template <dir>` and wrap the blocks in
     `shell.html` with `tokens.css` and `components.css` inlined. Its
     component `preview.html` templates use the class contract from
     `template-format.md`. ID badges and insertion points become an overlay
     that can be switched off.
   - Record how the low-res copy is made: macOS `sips` or an installed
     `magick` where present, otherwise a full-size copy with one warning.

   Why: moves "the composer blueprint is amended"; the composer is not built
   yet, so changing its spec now costs nothing and stops it shipping a media
   flow that writes to the CMS early. Verify: `python3 scripts/blueprint.py
   check` (from the implementation-blueprint skill) passes on the amended
   file, and a reader can find each of the four changes under its Decisions
   and Steps.

### Lane: format (owns: plugins/cm-agent/skills/building-site-templates/references/template-format.md, plugins/cm-agent/skills/building-site-templates/scripts/validate-template.mjs, plugins/cm-agent/skills/building-site-templates/assets/sample.html, tests/fixtures/templates/format/**)

2. [x] Write `references/template-format.md` and `assets/sample.html`:
   - The folder layout and `template.json` fields.
   - The class contract: one class per composer component (heading,
     paragraph, list, quote, callout, image, gallery, video, audio, embed,
     button, divider, code) plus `.cm-content` for the container.
   - The token names `tokens.css` must define, at least text, background,
     link, accent, rule colour, body and heading font stacks, type scale,
     content width and block spacing.
   - The sample page marks up every component with the contract.

   Why: moves "the sample render shows every composer component"; every
   source and the composer meet at this contract. Verify: every class in the
   contract appears in `sample.html`, checked by `validate-template.mjs
   --self-test`.
3. [x] Write `scripts/validate-template.mjs`. It rejects:
   - a missing file or a missing required token
   - `header`, `nav`, `footer` or `aside` in `shell.html`, or rules for them
     in `components.css`
   - a `url()` or `src` pointing anywhere but the template's own folder or
     an allowed font host

   It warns:
   - when a contract class has no rule (the component falls back to neutral
     values)
   - when body text against background measures under 4.5:1, computed from
     the token values with the WCAG relative-luminance formula

   Why: moves "passes `validate-template.mjs`" and "loads nothing from the
   network except an allowed font host". Verify: `--self-test` passes one
   valid template and at least six rejected ones, each naming the file and
   the rule broken. It includes a measured case: #767676 on #ffffff reports
   4.54:1 and passes.

### Lane: sources (owns: plugins/cm-agent/skills/building-site-templates/references/from-design-system.md, plugins/cm-agent/skills/building-site-templates/references/from-stylesheets.md, plugins/cm-agent/skills/building-site-templates/references/from-website.md, plugins/cm-agent/skills/building-site-templates/scripts/build-template.mjs, plugins/cm-agent/skills/building-site-templates/scripts/render-sample.mjs, tests/fixtures/templates/sources/**; after: format)

4. [x] Write `references/from-website.md`, with a self-contained script that runs
   in the page through a browser's JavaScript tool:
   - It finds the article element (`article`, `main`, `[role=main]`, then
     the largest text block).
   - It reads computed styles for the container and for the first element of
     each contract role inside it.
   - It returns JSON.

   The reference says to open a real post, not the home page, and never to
   read outside the container. Why: moves "uses the page's article styles and
   none of its header, navigation or footer". Verify: run on
   `tests/fixtures/templates/sources/website/post.html` in a browser. The
   returned JSON holds the article's font and colours, and none of the values
   unique to the fixture's header and footer.
5. [x] Write `scripts/build-template.mjs`, which turns that JSON, or a token map
   read from any other source, into `cms-template/`. It keeps Google Fonts as
   a stylesheet link, gives every other font a fallback stack, and records in
   `template.json` any role it could not map. Why: moves "writes a
   `cms-template/` folder that passes `validate-template.mjs`". Verify:
   `--self-test` passes, and building from the fixture website JSON then
   running `validate-template.mjs` on the result exits 0.
6. [x] Write `references/from-design-system.md` and
   `references/from-stylesheets.md`:
   - Design System artifact: list its files, read the token files, map token
     names onto the template's names.
   - Local stylesheets: read `theme.json`, CSS custom properties, a Tailwind
     theme or `DESIGN.md`, scoped to content-area rules.
   - WordPress: take `cms-sync.json` `styles.tokens` when present.

   Why: moves the objective's "styled like the content area of the site";
   most authors have one of these, and they beat reading a live page.
   Verify: building from `tests/fixtures/templates/sources/astro/global.css`
   and from `tests/fixtures/templates/sources/design-system/tokens.json`
   each produces a template that passes the validator. Each template's
   body-text colour equals the source value.
7. [x] Write `scripts/render-sample.mjs`, which inlines a template into
   `sample.html` and writes one self-contained `sample-preview.html`. Why:
   moves "the sample render shows every composer component"; the author
   approves the look before any post uses it. Verify: `--self-test` passes,
   and rendering with the website-fixture template gives a page with every
   contract class. Its only `http` URLs are on allowed font hosts.

### Lane: skill (owns: plugins/cm-agent/skills/building-site-templates/SKILL.md, tests/fixtures/templates/skill/**; after: format, sources)

8. [x] Write `SKILL.md`:
   1. Ask once whose site it is (own, client or other) and record it. The
      answer never blocks the run.
   2. Pick the source in fidelity order, or take the one the author names.
   3. Extract using the matching reference.
   4. Build and validate.
   5. Render the sample and show it (an artifact in Claude, a local file
      elsewhere).
   6. Revise on spoken feedback ("headings are too big", "links should be
      the brand green").
   7. Save `cms-template/` once approved.

   Re-running replaces the template only after a yes. The description states
   it runs once per site, not per post. Why: moves every criterion; this is
   the loop the author runs. Verify: walking
   `tests/fixtures/templates/skill/script.md` (point at the fixture page,
   ask for one change, approve) in Claude ends with an approved
   `cms-template/` that passes the validator. The one requested change is
   visible in the sample.

### Lane: lead (after: composer-amend, format, sources, skill)

9. [x] Add the three new `--self-test` runs to `.github/workflows/ci.yml`. Run
   `node scripts/version.mjs cm-agent minor`. Add a `CHANGELOG.md` entry and
   the README skill-table row. Why: moves "ship gates pass". Verify: the five
   commands in CLAUDE.md and the three new self-tests exit 0, and `npx skills
   add ./ -l` lists `building-site-templates`.

## Acceptance Criteria

- [x] Pointing the skill at the fixture website page writes a `cms-template/`
  that passes `validate-template.mjs`. Its sample render shows every composer
  component in the page's article styles, with none of its header,
  navigation or footer.
- [x] Templates built from the fixture Astro stylesheet and the fixture
  Design System tokens also pass, with body-text colour equal to the source
  value.
- [x] The sample render loads nothing from the network except an allowed
  font host. Any other font is named with its fallback.
- [x] A template containing page chrome, or a remote image, is rejected with
  the file and rule named. Body text under 4.5:1 is reported as a warning.
- [x] The composer blueprint is amended: media stays local until publish,
  working CDN links are kept and never uploaded, the artifact preview uses
  low-res copies that are never published, components carry per-target
  support with compose-time warnings, and the preview takes `--template`.
- [x] Ship gates pass: `claude plugin validate . --strict`, `npx skills add
  ./ -l`, every `--self-test`, and `node scripts/version.mjs --check-bumped
  origin/main` exit 0.

## Verification

1. In Claude Code with the plugin installed from this branch, say "build a
   template from this page" and give the fixture page
   `tests/fixtures/templates/sources/website/post.html`, opened in the
   built-in browser. Answer "my own site" when asked.
2. The sample preview appears as an artifact. Every component is styled like
   the fixture's article. No header, navigation or footer appears, and the
   network panel shows no request outside the allowed font hosts.
3. Say "make the links green". The same artifact updates. Approve, and
   `cms-template/` is written beside `cms-publish.json`.
4. Run `node
   plugins/cm-agent/skills/building-site-templates/scripts/validate-template.mjs
   cms-template` from that project and see exit 0.
5. Read the amended composer blueprint and confirm each media and capability
   change, then run the repository's gate commands and the three new
   self-tests.

## Follow-ups

- Build the composer from its amended blueprint. Its preview lane is where
  `--template` actually renders a post.
- Templates for Strapi, Drupal, Contentful and Hugo sites. Most have no style
  source of their own, so they fall back to the live site or a design system.
- A visual diff of the sample against the live article, scored per component,
  for authors who want a number.
- Dark-mode templates where the site has one.

## Open Questions

None. All three were answered on 2026-12-20 and are now in Decisions:
- the low-res copy uses `sips` or `magick`, or a full-size copy with a warning
- a site the user does not own is the user's call
- `cms-template/` is committed

**Approval:** approved on 2026-12-20 with those answers.
