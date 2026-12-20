---
name: composing-content
description: Composes a blog post as a live visual preview that the author edits in plain speech, placing images, video, embeds, quotes and other components by block ID, then serializes the same document to WordPress block markup or Astro MDX for publishing. Use when the user wants to build, arrange or visually edit a post or page, add or move media and embeds in one, preview a post before publishing, or edit an existing post block by block.
license: MIT
compatibility: Requires Node 18+. Low-res preview copies use macOS sips or ImageMagick when present. Media upload and publishing need the target CMS's credentials in the environment.
metadata:
  author: shawn-sandy
  version: "0.1.0"
allowed-tools: Read Write Edit Glob Grep Bash(node:*) Bash(sips:*) Bash(magick:*)
---

# Composing content

The author sees their post as a preview while they build it, and changes it by
saying what they want: "put an image above the second paragraph", "make b4 a
pull quote", "move the list to the end". One document, `content.json`, is the
source of truth. The preview and every CMS output are generated from it.

**Nothing reaches the CMS while composing.** Attached files stay in a `media/`
folder beside `content.json`. They are uploaded only in the publish step, after
the author confirms where each one goes, and the post is published only at the
end, through `publishing-content` and its own dry run and confirmation.

## The pieces

| File | What it is |
| --- | --- |
| `content.json` | The post: a title, and an ordered list of blocks, each with a stable ID (`b1`, `b2`, …). |
| `scripts/content-model.mjs` | Creates the document and applies edits. |
| `scripts/validate-content.mjs` | Checks the document, and with `--target` the CMS output. |
| `scripts/render-preview.mjs` | Renders the preview page. |
| `scripts/serialize.mjs` | Writes WordPress block markup or Astro MDX. |
| `scripts/import.mjs` | Turns an existing post into `content.json`. |
| `assets/components/` | One folder per component: its fields, the questions to ask, and its templates. |

Run the scripts from this skill's folder. Each has `--self-test`.

References, read when the step needs them:

- [references/content-model.md](references/content-model.md): the document
  format and the five edit operations. Read before the first edit.
- [references/editing-by-voice.md](references/editing-by-voice.md): turning a
  spoken request into operations, and when to ask. Read before the first edit.
- [references/components.md](references/components.md): the manifest format and
  how to add a component.
- [references/platforms.md](references/platforms.md): how to show the preview in
  Claude, ChatGPT and other agents. Read before the first render.
- [references/media.md](references/media.md): where attached files live,
  low-res preview copies, and the upload at publish. Read before the author
  attaches a file and before publishing.
- [references/serializers.md](references/serializers.md): the outputs, the
  importer, and adding a CMS target. Read before serializing or importing.

## The loop

### 1. Start

Find out what the author is starting from:

- **An idea or notes.** Draft the post as blocks: an opening paragraph,
  headings, paragraphs, a list where the notes are a list. Keep it short; the
  author will shape it.
- **A draft** in Markdown, or **an existing post**. Import it:

  ```bash
  node scripts/import.mjs draft.md -o content.json
  ```

  Tell the author how many blocks were kept as raw HTML and why (the importer
  could not match them to a component). They are kept, never dropped.
- **Nothing yet.** Ask what the post is about, then draft as for an idea.

### 2. Settle the target

Read `cms-publish.json` at the project root if it exists: `cms` gives the
target (`wordpress`, or `astro` for Astro content collections) and
`contentTypes` gives the fields the post needs. If there is no spec, ask which
CMS the post is for. Composing can start with `target: null`; it must be set
before serializing. For any other CMS, say that this skill writes WordPress and
Astro output today, and offer to compose now and publish the text through
`publishing-content` later.

If there is more than one content type, ask which one. Put the content type's
other fields (date, tags, excerpt) in `meta` as the author gives them.

Look for two more files beside `cms-publish.json`:

- `cms-template/`, made by the `building-site-templates` skill. When it
  exists, add `--template cms-template` to every render, so the preview is in
  the site's own content-area styles. When it does not, use the neutral look
  and mention once that `building-site-templates` can match the site.
- `cms-sync.json`. The validator reads its `capabilities` table by itself, to
  know which components the site supports.

### 3. Build, validate, render

```bash
node scripts/content-model.mjs new content.json --title "Spring garden notes" --target wordpress
```

Add the first blocks with `apply` (see `content-model.md`), then:

```bash
node scripts/validate-content.mjs content.json
```

```bash
node scripts/render-preview.mjs content.json -o preview.html
```

Fix every validation error before rendering. A `WARN` line is not an error: it
names a block whose component is not native on the target, and how it will
publish instead (a gallery on Astro becomes a run of images). Tell the author
when the block is added, not at publish, and carry on if they are happy.

Show the preview the way
`platforms.md` describes for the platform in use: an artifact in Claude, one
`preview.html` elsewhere. Then tell the author, in a line or two, that every
block has an ID they can point at and give two example commands.

### 4. Edit, on every request

1. **Resolve** the request into operations, following `editing-by-voice.md`. If
   the target matches more than one block, or none, ask and name the
   candidates by ID. Do not edit in that turn.
2. **Ask only what the component needs.** Read the component's
   `component.json`. For each required field that is still empty and has an
   `ask`, put that question to the author, all in one message. Ask nothing
   else. An image always needs alt text, or an explicit "it's decorative".
3. **Keep the previous version**, so the change can be shown:

   ```bash
   node -e "require('fs').copyFileSync('content.json','content.prev.json')"
   ```

4. **Apply** all the operations from this request as one batch:

   ```bash
   node scripts/content-model.mjs apply content.json '[{"op":"move","id":"b6","where":"end"}]'
   ```

5. **Validate.** If it fails, fix the fields or restore `content.prev.json`,
   and tell the author what was wrong.
6. **Render the same preview again**, marking what changed:

   ```bash
   node scripts/render-preview.mjs content.json --diff content.prev.json -o preview.html
   ```

   Update the same artifact or overwrite the same file. Never make a new
   preview per edit. When the author wants to see the post as a reader will,
   render once with `--no-overlay`, which drops the ID badges, insertion points
   and change marks; the next edit brings them back.
7. **Say what changed, by block ID**, in one or two lines: "Moved the list
   **b6** to the end." Mention any removed ID.

A file the author attaches follows `media.md`: copy it into `media/`, save a
low-res copy in `media/preview/` for the preview, and point the block at the
local file. Upload nothing. A link that already works from the site, such as a
CDN URL, is kept as it is and never uploaded.

### 5. Polish the words

When the structure is settled, offer once, and only for text blocks
(paragraph, heading, list, quote, callout):

- `humanize-text`, to remove AI writing tells.
- `writing-in-a-saved-voice`, when the project has a `voice/` folder.

Run the chosen skill on the text of the blocks the author names, then write the
results back with `update` operations, so IDs and order do not change. Leave
links and inline marks in place.

### 6. Serialize and hand off

When the author says the post is ready:

1. Make sure `target` is set. Then run the publish step in `media.md`: list
   each file still in `media/`, name where it will go, get a yes, upload or
   copy it, and rewrite its block to what the CMS gave back.
2. Validate for the target. This also checks the output:

   ```bash
   node scripts/validate-content.mjs content.json --target wordpress
   ```

3. Serialize:

   ```bash
   node scripts/serialize.mjs content.json --json -o post.json
   ```

   For Astro, add `--site .` so embeds can use components the site already
   has, and write the `.mdx` file instead of `--json`.
4. Hand the result to `publishing-content`: `title`, the body (`content` for
   WordPress, the MDX file for Astro) and `meta`. That skill maps the fields
   onto `cms-publish.json`, shows its dry run, and asks before publishing and
   again before going live. Do not publish from this skill, and do not skip its
   confirmations because the author has already approved the preview.

Keep `content.json`. It is how the post is edited again later.

## Rules

- `content.json` is the only thing edited. Never hand-edit the preview or the
  serialized output.
- IDs are never reused and never change when a block moves. Report changes by
  ID.
- One preview per post, updated in place.
- The preview loads nothing from the network, apart from web fonts a site
  template names and an image given as a link with no preview copy. Embeds and videos appear as placeholder cards; say so the
  first time one is added.
- The site template styles the preview only. Never put its CSS in the
  serialized output.
- No image without alt text or an explicit decorative mark. The validator
  enforces it; do not work around it with empty or filler alt text.
- No upload before the publish step, and no upload or publish without a clear
  yes for that specific action. Files in `media/preview/` are never published.
- Never print a credential. Read them from the environment variables named in
  `cms-publish.json`.

## When something goes wrong

| What happens | Do |
| --- | --- |
| `apply` reports "there is no block" | The ID does not exist. List the real IDs and ask. The file was not changed. |
| The validator names a path such as `blocks[4].fields.alt` | Fix that field, asking the author if the value is theirs to give. |
| A link's host is refused | Name the hosts the component accepts. Offer a button or a paragraph link instead. |
| `--target wordpress` reports a local file | Expected until the publish step has run. Follow `media.md`. |
| The validator prints `WARN` for a block | The component is not native on the target. Say how it will publish, and offer the closest native component. |
| `--template` is refused | The template folder is incomplete or loads from outside it. Run `building-site-templates`' validator, or render without `--template`. |
| The author wants a component that does not exist | Offer the closest one. A new component is a folder of data; see `components.md`. |
| The author wants to undo | Restore `content.prev.json` for the last change. Older versions are not kept. |
