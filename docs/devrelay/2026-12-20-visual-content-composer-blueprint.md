---
status: in-progress
type: feature
created: 2026-12-20
---

# Blueprint: Compose a post by talking to it, watching it change, and publishing it anywhere

## Objective

A blog author working in Claude or ChatGPT sees their post as a live visual preview while they build it. They edit it in plain speech ("put an image above the second paragraph", "drop an Instagram embed after the intro", "make block 4 a pull quote"). For each component, the agent asks only what that component needs (a link, alt text, a caption) and saves uploaded files to the CMS's own media library. The finished post then publishes to WordPress or an Astro site from the same document, without reformatting. Done when: starting from `tests/fixtures/compose/idea.md`, a scripted run of ten spoken edits produces a preview showing every block in order with its ID. The same document then converts to WordPress block markup and to Astro MDX. Both pass `validate-content.mjs --target`, and the WordPress result opens in the block editor with no "invalid block" warnings.

## Context

- **Why now:** cm-agent can find a CMS and publish a finished draft, but the author never sees the post they are making. Content management means arranging content, not just writing text: images, video, embeds, quotes, calls to action. OnCue already proved the pattern: a generated HTML review page the person checks and steers before anything costly happens. This brings that pattern to articles.
- **Platforms:**
  - In Claude, the preview is an artifact that is updated in place after each edit, so the person watches one page change.
  - In ChatGPT and other agents, it is a single self-contained HTML file the agent regenerates and shows.
  - No mod, extension or platform-only feature is used, because a mod would lock the plugin to one host.
- **The core idea:** a CMS-neutral content document, `content.json`. It is an ordered list of blocks, each with a short stable ID (`b1`, `b2`, and so on). Every edit is a change to that document. The preview, the speech targets and every CMS output are generated from it, so there is one source of truth, as with the blueprint spec and OnCue's `short.json`.
- **Components:** each block type comes from a component manifest: its fields, the questions to ask, validation rules, how it looks in the preview, and how it serializes per CMS. Adding a component means adding one manifest folder, not changing the agent.
- **Media:** files go into the CMS itself. That means the WordPress media library, or the site's assets folder for git-based sites. The document stores the returned ID and URL. A file the person attaches in chat is uploaded only after they confirm where it is going.
- **Constraints carried from the repo:**
  - zero dependencies, Node 18+ ES modules, and no package.json
  - each script ships a `--self-test`
  - `SKILL.md` stays under 500 lines, with references one level deep
  - adding a skill is a minor version bump
- **Dependency:** media upload to WordPress builds on the WordPress connector blueprint (`2026-12-20-wordpress-and-static-schemas-blueprint.md`). The media lane waits for it to merge.
- **Risks and mitigations:**
  - *Ambiguous speech targets* ("the image" when there are two): the agent resolves against block IDs and visible text, and asks when two blocks match.
  - *Block markup that WordPress rejects:* serializers emit core blocks only, and a fixture is opened in the block editor to check.
  - *Embeds that break or track readers:* the preview shows a static placeholder card rather than loading third-party scripts, and a CMS output uses the CMS's own embed (WordPress's oEmbed block) rather than raw script tags.
  - *Inaccessible output:* images cannot be added without alt text (or an explicit "decorative" mark), and the validator enforces it.
  - *Scope creep across every CMS:* this blueprint ships WordPress and Astro outputs. Ghost, Sanity Portable Text and Hugo shortcodes follow the same serializer contract later.

## Decisions

- A block document (`content.json`) is the source of truth, not HTML or Markdown, because a speech edit must target one block reliably and every CMS output is generated from it.
- Block IDs are short and never reused (`b7` stays `b7` after reordering, and a deleted ID is never reissued), so "block 7" means the same thing all session.
- The composer is one new skill, `composing-content`, with its components, scripts and references inside it, so it installs on its own with `npx skills add ./ --skill composing-content`.
- Components are JSON manifests under `assets/components/<name>/`, each with `component.json` (fields, prompts, validation) and per-target templates, so a new component is data, not code.
- The first component set is: heading, paragraph, list, quote, callout, image, gallery, video (YouTube or Vimeo), audio, embed (Instagram, X, TikTok, Bluesky), button, divider and code.
- The preview loads no third-party scripts or remote fonts. Embeds render as labelled placeholder cards with the link, so the page works offline and inside any artifact sandbox.
- Placement is spoken relative to a block: `above`, `below`, `replace`, `move to`, `at start`, `at end`. That covers "place an image above this" without a cursor.
- Media goes to the CMS's own library. The composer never hosts files itself.
- Publishing stays with `publishing-content`. The composer hands it serialized fields and keeps every existing dry run and confirmation rule.
- Build Team builds this from the approved blueprint: one part per lane, merged in `after:` order.
- Answered 2026-12-20: the first targets are WordPress and Astro; the skill is named `composing-content`; Astro embeds are plain links, plus the site's own components when detection finds them; the composer publishes only at the end.
- Component templates use a small Mustache subset: `{{field}}` (escaped for the target), `{{{field}}}` (raw), `{{#field}}` and `{{^field}}` sections, and the helpers `{{json field}}` and `{{md field}}`. If exact block markup proves hard to match with it, switch to Handlebars.
- `html` is a built-in raw block type, not an author-facing component. The importer uses it for anything it does not recognise, and every serializer passes it through.
- `content.json` also carries `nextId`, so a deleted ID is never reissued, and `meta`, for frontmatter and post fields.
- The preview inlines local image and audio files as `data:` URLs. A media library URL returned by an upload is used as it is.
- `tests/fixtures/compose/idea.md` belongs to the composer lane. The Astro build check runs in a scratch copy of `tests/fixtures/astro-v5/` with `@astrojs/mdx` added.

## Files

- plugins/cm-agent/skills/composing-content/SKILL.md (new): the compose loop: start, preview, edit, ask, hand off to publishing.
- plugins/cm-agent/skills/composing-content/references/content-model.md (new): the `content.json` format, block IDs and edit operations.
- plugins/cm-agent/skills/composing-content/scripts/content-model.mjs (new): load, apply an edit, assign IDs, with `--self-test`.
- plugins/cm-agent/skills/composing-content/scripts/validate-content.mjs (new): structure, component fields, alt text and `--target` checks, with `--self-test`.
- plugins/cm-agent/skills/composing-content/assets/components/** (new): one folder per component.
- plugins/cm-agent/skills/composing-content/references/components.md (new): the manifest format and how to add a component.
- plugins/cm-agent/skills/composing-content/scripts/render-preview.mjs (new): `content.json` → one self-contained HTML page, with `--self-test`.
- plugins/cm-agent/skills/composing-content/assets/preview.html (new): the preview page template.
- plugins/cm-agent/skills/composing-content/scripts/serialize.mjs (new): `content.json` → WordPress block markup or Astro MDX, with `--self-test`.
- plugins/cm-agent/skills/composing-content/references/serializers.md (new): the target contract, so Ghost, Sanity and Hugo can be added later.
- plugins/cm-agent/skills/composing-content/scripts/import.mjs (new): an existing Markdown, MDX or WordPress post → `content.json`, with `--self-test`.
- plugins/cm-agent/skills/composing-content/references/media.md (new): uploading to the CMS media library or assets folder, and recording the result.
- plugins/cm-agent/skills/composing-content/references/editing-by-voice.md (new): resolving spoken targets and placements, and when to ask.
- plugins/cm-agent/skills/composing-content/references/platforms.md (new): artifact in Claude, HTML file in ChatGPT and others.
- tests/fixtures/compose/** (new): one folder per lane.
- .github/workflows/ci.yml, plugin.json and marketplace.json (through `version.mjs`), CHANGELOG.md, README.md (modified): lead lane only.

## Steps

### Lane: model (owns: plugins/cm-agent/skills/composing-content/references/content-model.md, plugins/cm-agent/skills/composing-content/scripts/content-model.mjs, plugins/cm-agent/skills/composing-content/scripts/validate-content.mjs, tests/fixtures/compose/model/**)

1. [x] Write `references/content-model.md` and `scripts/content-model.mjs`:
   - Define `content.json` as `{ version, title, target, blocks: [{ id, type, fields }] }`.
   - Define the edit operations `insert(type, fields, where, anchorId)`, `update(id, fields)`, `move(id, where, anchorId)`, `remove(id)` and `retype(id, type)`.
   - Assign IDs that are never reused.

   Why: moves "a scripted run of ten spoken edits produces a preview showing every block in order with its ID"; every other lane reads this format. Verify: `node scripts/content-model.mjs --self-test` passes cases for each operation, including moving a block and confirming its ID is unchanged, and deleting `b3` then inserting a block that gets a new ID rather than `b3`.
2. [x] Write `scripts/validate-content.mjs`. It checks structure and unique IDs, required component fields against each manifest, alt text on every image unless the image is marked decorative, and allowed URL hosts for video and embed. With `--target wordpress|astro` it checks the serialized output as well. Why: moves "both pass `validate-content.mjs --target`"; it catches bad content before the preview or a publish. Verify: `--self-test` passes at least one valid document and at least eight rejected ones (duplicate ID, an image with no alt text, a YouTube block given a non-YouTube link, and so on), and each rejection names the exact path, such as `blocks[4].fields.alt`.

### Lane: components (owns: plugins/cm-agent/skills/composing-content/assets/components/**, plugins/cm-agent/skills/composing-content/references/components.md, tests/fixtures/compose/components/**; after: model)

3. [x] Write `references/components.md` and the manifest format. Each `component.json` gives `name`, `label`, spoken aliases ("photo" → image, "IG post" → embed), `fields` with types, the `ask` prompt and validation for each field, and one template per target (`preview.html`, `wordpress.html`, `astro.mdx`). Why: moves "for each component, the agent asks only what that component needs"; the questions come from the manifest, not from the agent's guesswork. Verify: a reviewer can add a dummy component by following only `components.md`, and `validate-content.mjs` accepts a document that uses it.
4. [x] Add the thirteen first-set components in `assets/components/`. Why: moves "an Instagram embed", "an image above", "a pull quote" and the rest of the ten-edit script; these are the pieces the author places. Verify: every component has all three templates, and its fixture under `tests/fixtures/compose/components/` passes `validate-content.mjs`. The embed component's `ask` list requests only the post link, and it rejects a link from an unsupported host.

### Lane: preview (owns: plugins/cm-agent/skills/composing-content/scripts/render-preview.mjs, plugins/cm-agent/skills/composing-content/assets/preview.html, tests/fixtures/compose/preview/**; after: model)

5. [x] Write `assets/preview.html` and `scripts/render-preview.mjs`. The page shows the post as a reader would, plus:
   - an ID badge on each block
   - a numbered insertion point between blocks
   - a short legend of example commands
   - embed placeholders
   - light and dark modes and a visible focus style

   The output is one self-contained file with nothing loaded from the network. Why: moves "a preview showing every block in order with its ID"; the person sees what they are making and has words to point at it. Verify: `render-preview.mjs --self-test` passes, and rendering `tests/fixtures/compose/preview/all-components.json` produces a page that contains every ID and no `http` URLs in `src` or `href` attributes other than the link text of embed cards.
6. [x] Make the renderer accept `--highlight <id>` and `--diff <previous.json>` so the regenerated page marks the block just changed. Why: moves the same criterion; after a spoken edit the person should spot the change without reading the whole page. Verify: rendering with `--diff` against the fixture's previous version marks exactly the blocks that changed.

### Lane: serializers (owns: plugins/cm-agent/skills/composing-content/scripts/serialize.mjs, plugins/cm-agent/skills/composing-content/references/serializers.md, plugins/cm-agent/skills/composing-content/scripts/import.mjs, tests/fixtures/compose/serializers/**; after: model, components)

7. [x] Write `scripts/serialize.mjs` and `references/serializers.md`:
   - WordPress output is core block markup (`<!-- wp:image {"id":123} -->`), with embeds as `core/embed` blocks.
   - Astro output is MDX with frontmatter from the spec fields, images as Markdown or the site's image component, and embeds as plain links or a component the site already has. Detection reports which components exist.

   Why: moves "the same document then converts to WordPress block markup and to Astro MDX"; one document, two CMSes. Verify: `serialize.mjs --self-test` passes, and the WordPress output of the all-components fixture pasted into a local block editor (the code editor view) shows no "This block contains unexpected or invalid content" warnings.
8. [x] Write `scripts/import.mjs`, which turns an existing post into `content.json`. It handles Markdown or MDX by headings, paragraphs, images and links, and WordPress block markup block by block. Anything it does not recognise becomes a raw `html` block, never dropped. Why: moves the objective's "manage your whole blog": the author can edit posts that already exist, not only new ones. Verify: importing then serializing the fixture post gives back equivalent output, compared after whitespace normalisation, and an unrecognised block survives the round trip as a raw `html` block.

### Lane: media (owns: plugins/cm-agent/skills/composing-content/references/media.md, tests/fixtures/compose/media/**; after: model)

9. [x] Write `references/media.md`:
   - For WordPress, upload with `POST /media` from the connector guide, then record `mediaId`, `url` and dimensions in the block.
   - For git sites, copy the file into the content type's assets folder and record its path.
   - For audio and video files, the same flow applies. Video links (YouTube or Vimeo) need no upload.
   - Always state where the file will go, and get a yes, before uploading.

   Why: moves "uploaded files are saved to the CMS's own media library"; no separate file host. Verify: on a local WordPress, following `media.md` uploads `tests/fixtures/compose/media/photo.jpg`, the block records the returned ID, and the preview shows the image from the uploaded URL.

### Lane: composer (owns: plugins/cm-agent/skills/composing-content/SKILL.md, plugins/cm-agent/skills/composing-content/references/editing-by-voice.md, plugins/cm-agent/skills/composing-content/references/platforms.md, tests/fixtures/compose/composer/**; after: model, components, preview, serializers, media)

10. [x] Write `references/editing-by-voice.md`:
    - Resolve a target in this order: ID ("block 4"), ordinal ("the second paragraph"), quoted text ("the paragraph starting 'When we…'"), type ("the image"). Ask when more than one block matches.
    - Map placements to operations.
    - Map aliases to components through the manifests.
    - Batch several edits in one sentence into one preview update.

    Why: moves "edits it in plain speech"; this is how speech becomes edits. Verify: each of the ten commands in `tests/fixtures/compose/composer/script.md` maps to the expected operation in the expected-results table beside it, and the two deliberately ambiguous commands lead to a question rather than an edit.
11. Write `references/platforms.md` and `SKILL.md`. The loop is:
    1. Start from an idea, a draft, or an imported post.
    2. Ask the target CMS (or read `cms-publish.json`) and the content type.
    3. Build `content.json`, validate it and render the preview.
    4. After each request, apply the edits, re-validate, re-render the same artifact or file, and say what changed by block ID.
    5. Offer `humanize-text` and `writing-in-a-saved-voice` on text blocks.
    6. Serialize, then hand the fields to `publishing-content`.

    Why: moves every criterion; this is the loop the author lives in. Verify: walking `script.md` in Claude ends with one artifact updated in place, never a new one per edit. Walking it in ChatGPT or another agent ends with a single `preview.html` regenerated each time.

### Lane: lead (after: model, components, preview, serializers, media, composer)

12. Add every new `--self-test` to `.github/workflows/ci.yml`, run `node scripts/version.mjs cm-agent minor`, add a `CHANGELOG.md` entry, and add `composing-content` to the README skill table. Why: moves "ship gates pass"; projects that installed the plugin pick it up once the version moves. Verify: all five commands in CLAUDE.md pass, plus each new self-test, and `npx skills add ./ -l` lists `composing-content`.

## Previews

- Composer preview page (steps 5, 6)
  cm-agent has no stylesheet, so this uses a neutral system palette. Body text #1a1a1a on #ffffff measures 17.4:1. Badge text #ffffff on #2b5cd6 measures 5.6:1. Dark body text #ececec on #161616 measures 15.9:1. The changed block shows a highlight next to block b3.
  ```html
  <!doctype html>
  <html lang="en">
  <head>
  <meta charset="utf-8">
  <title>Preview: Spring garden notes</title>
  <style>
  :root{--bg:#fff;--fg:#1a1a1a;--muted:#555;--line:#d8d8d8;--accent:#2b5cd6;--hl:#fff6d6}
  @media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#ececec;--muted:#b3b3b3;--line:#3a3a3a;--accent:#2b5cd6;--hl:#3a3220}}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,sans-serif}
  main{max-width:40rem;margin:0 auto;padding:1.5rem}
  .legend{font-size:.85rem;color:var(--muted);border:1px solid var(--line);border-radius:8px;padding:.5rem .75rem}
  .block{position:relative;border:1px solid transparent;border-radius:8px;padding:.5rem .75rem .5rem 3.25rem;margin:.25rem 0}
  .block:focus-visible,.block.is-focus{outline:3px solid var(--accent);outline-offset:2px}
  .block.changed{background:var(--hl);border-color:var(--line)}
  .id{position:absolute;left:.5rem;top:.6rem;background:var(--accent);color:#fff;font:600 .75rem/1 ui-monospace,monospace;padding:.25rem .4rem;border-radius:4px}
  .slot{font-size:.75rem;color:var(--muted);text-align:center;border-top:1px dashed var(--line);margin:.25rem 0;padding-top:.15rem}
  .ph{border:1px dashed var(--line);border-radius:8px;padding:1.25rem;text-align:center;color:var(--muted)}
  @media (prefers-reduced-motion:reduce){*{transition:none;animation:none}}
  </style>
  </head>
  <body>
  <main>
  <p class="legend">Say things like "image above b3", "move b4 to the end" or "make b2 a quote".</p>
  <section class="block" tabindex="0"><span class="id">b1</span><h1>Spring garden notes</h1></section>
  <div class="slot">insert point 1</div>
  <section class="block is-focus" tabindex="0"><span class="id">b2</span><p>The first warm week always arrives before the soil is ready.</p></section>
  <div class="slot">insert point 2</div>
  <section class="block changed" tabindex="0" aria-describedby="chg"><span class="id">b3</span><div class="ph" role="img" aria-label="Image placeholder: raised beds at sunrise">Image: raised beds at sunrise</div><span id="chg" class="slot">Changed just now</span></section>
  <div class="slot">insert point 3</div>
  <section class="block" tabindex="0"><span class="id">b4</span><div class="ph">Instagram embed: placeholder card, link shown on publish</div></section>
  </main>
  </body>
  </html>
  ```

## Acceptance Criteria

- [x] Walking the ten-command script from `tests/fixtures/compose/idea.md` produces a preview that shows every block in order with its ID and marks the most recent change.
- [ ] Every component asks only the questions in its manifest. An embed asks for the link alone, and an image cannot be added without alt text or an explicit decorative mark.
- [ ] Ambiguous commands lead to a question naming the matching blocks, never a guessed edit.
- [ ] In Claude the whole session updates one artifact. In ChatGPT or another agent it regenerates one HTML file.
- [ ] A file the author attaches lands in the WordPress media library (or the site's assets folder) only after they confirm, and the block records the returned ID or path.
- [x] The same `content.json` serializes to WordPress block markup that the block editor accepts without warnings, and to Astro MDX that the site builds. Both pass `validate-content.mjs --target`.
- [x] Importing an existing Markdown or WordPress post and serializing it again gives equivalent output, with unknown blocks kept as raw HTML.
- [ ] Ship gates pass: `claude plugin validate . --strict`, `npx skills add ./ -l`, every `--self-test`, and `node scripts/version.mjs --check-bumped origin/main` exit 0.

## Verification

1. In a Claude session with the plugin installed from this branch, open `tests/fixtures/compose/` and say "turn this idea into a post for my WordPress site". A preview artifact appears with numbered blocks.
2. Read the ten commands in `composer/script.md` aloud or type them, one at a time. After each, the same artifact updates, the changed block is marked, and the agent says what changed by ID. The two ambiguous commands lead to questions instead of edits.
3. Attach `media/photo.jpg` and say "put this above b3". The agent names the destination, asks, uploads to the local WordPress, and the image appears in the preview.
4. Say "publish it as a draft". `publishing-content` shows its dry run with block markup in `content`, then creates a draft. Open it in the block editor and confirm there are no invalid-block warnings.
5. Repeat steps 1 and 2 in ChatGPT, or another agent, against `tests/fixtures/astro-v5/`. The output is one regenerated `preview.html`, and the serialized MDX builds with `npx astro build` in the fixture.
6. From the repository root, run the gate commands and every new self-test.

## Follow-ups

- Serializers for Ghost (Lexical), Sanity (Portable Text), Payload (Lexical) and Hugo (shortcodes), each following `serializers.md`.
- Click to select: the preview sends a block's ID to the chat when the author clicks it, where the host supports it. Speech stays the main path.
- Layout components: columns, a full-width section and a hero, and site-wide pieces (navigation, footer) for managing a whole site, not just posts.
- Generated images through an image connector, placed and uploaded the same way, with a cost shown first.
- Matching the preview to the site's own design system, read from its tokens or stylesheet, so the preview looks like the live site.
- Revision history: keep each `content.json` version so "undo the last three changes" works.
- A shared component library with @shawnsandy/astro-kit and auk, so the Astro serializer emits the site's real components.

## Open Questions

None. The four original questions are answered in Decisions.
