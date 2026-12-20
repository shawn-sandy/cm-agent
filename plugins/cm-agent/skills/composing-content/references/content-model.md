# The content model

`content.json` is the one source of truth for a post being composed. The
preview, the spoken targets and every CMS output are generated from it. Never
edit the preview or the serialized output by hand; change the document and
regenerate.

## Contents

- The document
- Block IDs
- Edit operations
- Applying edits
- Validating
- Inline text

## The document

```json
{
  "version": 1,
  "title": "Spring garden notes",
  "target": "wordpress",
  "meta": { "excerpt": "What to do in the first warm week." },
  "nextId": 4,
  "blocks": [
    { "id": "b1", "type": "paragraph", "fields": { "text": "The first warm week arrives early." } },
    { "id": "b2", "type": "heading", "fields": { "text": "Beds first", "level": 2 } },
    { "id": "b3", "type": "image", "fields": { "src": "beds.jpg", "alt": "Raised beds at sunrise" } }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `version` | Always `1`. |
| `title` | The post title. It is not a block. |
| `target` | `wordpress`, `astro`, or `null` until the author chooses. |
| `meta` | Post fields that are not blocks: frontmatter for Astro (`pubDate`, `tags`), or `excerpt` and similar for WordPress. |
| `nextId` | The number the next new block gets. It only goes up. |
| `blocks` | The post body, in reading order. |

Each block has an `id`, a `type` (a component name, or `html` for raw markup)
and `fields`. The fields a type takes come from its component manifest.

## Block IDs

IDs are `b1`, `b2`, `b3` and so on. Three rules keep "block 7" meaning the same
thing for the whole session:

- A new block always takes `b<nextId>`, and `nextId` then goes up by one.
- Moving or retyping a block never changes its ID.
- A removed ID is never given to another block.

IDs are therefore not positions. After a few edits the order might be `b1`,
`b9`, `b2`. Say the ID, not the position, when reporting a change.

## Edit operations

Every change to the body is one of five operations.

| Operation | Shape | Effect |
| --- | --- | --- |
| insert | `{ "op": "insert", "type", "fields", "where", "anchor" }` | Adds a block. `where` is `above`, `below`, `start`, `end` or `replace`. `anchor` is the ID it is relative to, needed for `above`, `below` and `replace`. `replace` removes the anchor and puts the new block, with a new ID, in its place. |
| update | `{ "op": "update", "id", "fields" }` | Merges the given fields into the block. A field set to `null` is removed. |
| move | `{ "op": "move", "id", "where", "anchor" }` | Moves a block. `where` is `above`, `below`, `start` or `end`. |
| remove | `{ "op": "remove", "id" }` | Deletes a block. |
| retype | `{ "op": "retype", "id", "type", "fields" }` | Changes the component and replaces the fields, keeping the ID. Pass the fields the new type needs, carrying text over where it fits. |

Change `title`, `target` and `meta` by editing those keys directly; they are
not blocks.

## Applying edits

```bash
node scripts/content-model.mjs new content.json --title "Spring garden notes" --target wordpress
```

```bash
node scripts/content-model.mjs apply content.json '[{"op":"insert","type":"divider","fields":{},"where":"end"}]'
```

`apply` takes one operation or an array. An array is all or nothing: if any
operation fails (an unknown ID, a bad `where`), the file is left untouched and
the error names the failing edit. On success it prints the changed and removed
IDs, which is what to pass to the preview's `--highlight`.

## Validating

```bash
node scripts/validate-content.mjs content.json
```

```bash
node scripts/validate-content.mjs content.json --target wordpress
```

The validator checks the structure, unique IDs, every field against its
component manifest, alt text on every image that is not marked decorative, and
allowed hosts for video and embed links. Each error names the exact path, for
example `blocks[4].fields.alt: is required unless `decorative` is true.`

With `--target` it also checks what that CMS cannot take (WordPress needs every
media file uploaded, which happens in the publish step) and then serializes the
document and checks the output. Validate after every edit and before every
render.

For the document's target it also prints a `WARN` line for each block whose
component is not native there. A warning does not fail validation. See
"Support" in `components.md`.

## Inline text

Fields of type `inline` (paragraph text, headings, list items, captions) hold
plain text with five optional tags: `<a href>`, `<strong>`, `<em>`, `<code>`
and `<br>`. Links must be `http`, `https` or `mailto`. Any other markup is
shown as literal text, never run. Write `&` and `<` as they are; the scripts
escape them for each output.
