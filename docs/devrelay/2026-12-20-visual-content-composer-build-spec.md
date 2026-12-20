# Build spec: visual content composer

Source: the approved blueprint
`docs/devrelay/2026-12-20-visual-content-composer-blueprint.md` (also published
as the claude.ai artifact "cm-agent blueprint: visual content composer"). Each
part is one lane; the blueprint's steps are the part's tasks. This spec adds
what the lanes share and does not re-plan anything.

## Locked decisions (from the developer, 2026-12-20)

- Strategy: sequence, in this session, in `after:` order: model, components,
  preview, media, serializers, composer, lead.
- The blueprint's four open questions take their defaults: WordPress and Astro
  targets; skill name `composing-content`; Astro embeds as plain links, plus a
  site's own components when detection finds them; nothing reaches the CMS
  until the author publishes at the end.
- Live checks: a throwaway WordPress (official `wordpress` and `mariadb`
  images, bound to `127.0.0.1`) for the block-editor and media checks, torn
  down afterwards with the developer's OK. `npx astro build` runs in a scratch
  copy of `tests/fixtures/astro-v5/`, never in the repo fixture. The Claude and
  ChatGPT walkthroughs stay with the developer and stay unticked.
- Minor version bump (adds a skill). The new skill starts at `0.1.0`.

## Blueprint amendments (approved with this spec)

These fill gaps the blueprint leaves. They are written back into the blueprint.

1. **Template syntax.** Component templates use a small Mustache subset:
   `{{field}}` (escaped for the template's target), `{{{field}}}` (raw),
   `{{#field}}…{{/field}}` (renders when truthy; repeats for each item of an
   array, with `{{.}}` for the item), `{{^field}}…{{/field}}` (renders when
   falsy), and two helpers: `{{json field}}` (JSON, safe inside a WordPress
   block comment) and `{{md field}}` (inline HTML to Markdown). No other logic.
   Escaping follows the template file: `.html` escapes HTML, `.mdx` escapes
   MDX's special characters.
2. **Raw `html` block.** `html` is a built-in block type in the model with one
   field, `html`. It is not one of the thirteen author-facing components. The
   validator accepts it, the preview shows it as an escaped code card, and
   every serializer passes it through unchanged. `import.mjs` uses it for
   anything it does not recognise.
3. **Document shape.** `content.json` also carries `nextId` (so IDs are never
   reused, even after a delete) and `meta` (frontmatter and post fields the
   serializers emit, such as `pubDate` or `excerpt`). The validator does not
   check `meta` against `cms-publish.json`; `publishing-content` already does.
4. **Preview images.** An image or audio field may name a local file
   (a path relative to `content.json`). The renderer inlines local files as `data:`
   URLs so the page stays self-contained. A `src` that is already a URL (a
   media library URL returned by an upload) is used as it is; the step 5
   check runs against a fixture that uses local files only.
5. **Fixture owners.** `tests/fixtures/compose/idea.md` belongs to the composer
   lane. The Astro build check uses a scratch copy with `@astrojs/mdx` added,
   so the `detecting-cms` fixture and its expected report do not change.

## Conventions (source: `CLAUDE.md` and the existing skills)

- Scripts: zero-dependency ES modules for Node 18+, `node:` imports only,
  single quotes, 2-space indent, semicolons, a usage comment at the top, and a
  `--self-test` flag that exits 0 on pass and 1 on failure, as
  `writing-publish-specs/scripts/validate-spec.mjs` does.
- Every script in the skill imports shared code from `scripts/content-model.mjs`
  by relative path. No other shared module.
- Markdown wrapped at about 80 columns; a reference over about 60 lines opens
  with `## Contents`. References are one level deep from `SKILL.md`.
- `SKILL.md` frontmatter: `name`, third-person `description` (what and when),
  `license: MIT`, `metadata.author`, `metadata.version: "0.1.0"`, and a
  space-separated `allowed-tools` with scoped Bash (`Bash(node:*)`). Body under
  500 lines.
- Versions move only through `node scripts/version.mjs cm-agent minor`.

## Data contracts (owned by the model lane; every lane builds against them)

### `content.json`

```json
{
  "version": 1,
  "title": "Spring garden notes",
  "target": "wordpress",
  "meta": {},
  "nextId": 5,
  "blocks": [
    { "id": "b1", "type": "heading", "fields": { "level": 2, "text": "Soil" } }
  ]
}
```

- `target` is `wordpress`, `astro` or `null` (not chosen yet).
- IDs match `^b[1-9][0-9]*$`. A new block gets `b<nextId>`, then `nextId`
  goes up by one. Nothing ever lowers `nextId`.

### Edit operations (`content-model.mjs` exports, also the `apply` CLI)

| Operation | Shape | Effect |
| --- | --- | --- |
| insert | `{ op: 'insert', type, fields, where, anchor }` | `where`: `above`, `below`, `start`, `end`, `replace`. `anchor` is required for `above`, `below`, `replace`. `replace` removes the anchor and puts the new block (new ID) in its place. |
| update | `{ op: 'update', id, fields }` | Merges fields; a `null` value removes that field. |
| move | `{ op: 'move', id, where, anchor }` | `where`: `above`, `below`, `start`, `end`. ID unchanged. |
| remove | `{ op: 'remove', id }` | The ID is never reissued. |
| retype | `{ op: 'retype', id, type, fields }` | Same ID, new type; fields replaced by `fields` (default `{}`). |

`applyEdits(doc, ops)` applies an array in order, all or nothing, and returns
`{ doc, changed }` where `changed` lists the IDs inserted, updated, moved or
retyped. CLI: `node content-model.mjs apply <content.json> '<op or [ops]>'`
writes the file and prints the changed IDs.

### Shared helpers (also exported from `content-model.mjs`)

- `loadComponents(dir?)`: reads every `assets/components/*/component.json`
  and its templates; returns a map by name, plus an alias map.
- `renderTemplate(source, data, mode)`: the Mustache subset above; `mode` is
  `html` or `mdx`.

### Component manifest (`assets/components/<name>/component.json`)

```json
{
  "name": "image",
  "label": "Image",
  "aliases": ["photo", "picture"],
  "fields": [
    { "name": "src", "type": "media", "required": true, "ask": "Which image file or URL?" },
    { "name": "alt", "type": "string", "required": true, "requiredUnless": "decorative", "ask": "Describe the image for someone who can't see it." },
    { "name": "decorative", "type": "boolean" },
    { "name": "caption", "type": "inline" },
    { "name": "mediaId", "type": "number" }
  ]
}
```

Field types: `string`, `inline` (text with `a`, `strong`, `em`, `code`, `br`
only; `href` must be `http`, `https` or `mailto`), `text`, `number`, `boolean`,
`enum` (with `values`), `url` (with optional `hosts`, an object of host to
provider slug), `media` (a local path or URL), `list` (array of `inline`),
`items` (array of objects, with its own `fields`). Templates beside it:
`preview.html`, `wordpress.html`, `astro.mdx`.

## Parts

Paths are relative to `plugins/cm-agent/skills/composing-content/` unless they
start with `tests/`.

| Part | Writes | Per-part checks (pass condition) |
| --- | --- | --- |
| model | `references/content-model.md`, `scripts/content-model.mjs`, `scripts/validate-content.mjs`, `tests/fixtures/compose/model/**` | Both self-tests exit 0. content-model covers every operation, a move keeps its ID, and delete `b3` then insert gives `b<nextId>`, not `b3`. validate-content has at least 1 valid and 8 rejected documents, each rejection naming its path (`blocks[4].fields.alt`). |
| components | `assets/components/**`, `references/components.md`, `tests/fixtures/compose/components/**` | 13 folders, each with `component.json` and all three templates. Each component's fixture passes `validate-content.mjs`. Embed asks only for the link and rejects an unsupported host. A dummy component added by following `components.md` alone validates (done in a scratch copy, then removed). |
| preview | `scripts/render-preview.mjs`, `assets/preview.html`, `tests/fixtures/compose/preview/**` | Self-test exits 0. Rendering `preview/all-components.json` contains every ID, and no `src` or `href` starting with `http` except embed-card link text. `--diff preview/previous.json` marks exactly the changed blocks. |
| media | `references/media.md`, `tests/fixtures/compose/media/**` | On the throwaway WordPress, following `media.md` uploads `media/photo.jpg`; the block records the returned ID; the preview shows the uploaded URL. |
| serializers | `scripts/serialize.mjs`, `scripts/import.mjs`, `references/serializers.md`, `tests/fixtures/compose/serializers/**` | Both self-tests exit 0. The WordPress output of the all-components fixture loads in the throwaway block editor with every block valid. Import then serialize of the fixture post round-trips after whitespace normalisation, and an unknown block survives as `html`. |
| composer | `SKILL.md`, `references/editing-by-voice.md`, `references/platforms.md`, `tests/fixtures/compose/idea.md`, `tests/fixtures/compose/composer/**` | `script.md` has ten commands with an expected-operation table, two of them ambiguous and expected to produce a question. Applying the table's operations to the idea's starting document with `content-model.mjs apply` validates and renders. `SKILL.md` under 500 lines with valid frontmatter. |
| lead | `.github/workflows/ci.yml`, `CHANGELOG.md`, `README.md`, version files through `version.mjs` | Whole-build checks below. |

## Shared files and owners

- `scripts/content-model.mjs`: model. Other lanes request changes; they do not
  edit it.
- `CHANGELOG.md`, `README.md`, `.github/workflows/ci.yml`, `plugin.json`,
  `marketplace.json`: lead.
- The blueprint file (ticks, status, amendments): the coordinator.
- `tests/fixtures/astro-v5/**`, `publishing-content/**`: nobody. Read only.

## Privacy rule

No credential reaches the repo or the chat. The throwaway WordPress admin
password and application password live only in the scratchpad and the
container. Examples use `example.com` and `localhost`.

Check: `grep -rnE "(sk-|ghp_|Bearer [A-Za-z0-9]{12,}|Basic [A-Za-z0-9+/=]{12,})" plugins tests`
prints nothing.

## Whole-build checks

- `claude plugin validate . --strict` exits 0.
- `npx skills add ./ -l` lists seven skills, including `composing-content`.
- `node scripts/version.mjs --self-test` and the `validate-spec.mjs` self-test
  pass, plus all five new self-tests.
- `node scripts/version.mjs --check-bumped origin/main` exits 0.
- The serialized MDX of the all-components fixture builds with `npx astro build`
  in the scratch Astro copy.
- Both serialized outputs pass `validate-content.mjs --target`.
- The privacy grep prints nothing.

## Open questions

None.

## Follow-ups

- The Claude and ChatGPT walkthroughs (blueprint Verification steps 1, 2 and 5)
  on the developer's machine.
- The blueprint's own follow-ups, unchanged.
- The `setting-up-local-cms` skill (its own approved blueprint) would replace
  the throwaway WordPress used here.

## Amendments built after the merge with main

The blueprint was amended on `main` on 2026-12-20 while this build was under
way. After merging, the amended steps (2, 3, 4, 5 and 9) were built on the same
branch, in the files their lanes already own:

- `component.json` `support` entries, and `validate-content.mjs` warnings with
  `cms-sync.json` `capabilities` taking precedence.
- `render-preview.mjs --template <dir>` and `--no-overlay`, preview copies from
  `media/preview/`, and the template class contract in every `preview.html`.
- `references/media.md` rewritten so nothing reaches the CMS before the publish
  step.

Checks added: the validator self-test covers the warning cases; the renderer
self-test covers the template, the overlay switch, refused templates and
preview copies; and the media flow was run against the throwaway WordPress.
