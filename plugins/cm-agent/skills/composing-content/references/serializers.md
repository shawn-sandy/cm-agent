# Serializers and the importer

One `content.json` becomes the body each CMS expects. A serializer is a target
name plus one template per component, so a new CMS is mostly new template
files.

## Contents

- Running the serializer
- WordPress output
- Astro output
- Site components for Astro
- Importing an existing post
- The target contract
- Adding a target

## Running the serializer

```bash
node scripts/serialize.mjs content.json --target wordpress -o post.html
```

```bash
node scripts/serialize.mjs content.json --target astro --site . -o post.mdx
```

`--target` defaults to the document's own `target`. `--json` prints
`{ "title", "content", "meta" }`, which is the shape to hand to
`publishing-content`. Always run
`node scripts/validate-content.mjs content.json --target <target>` first; it
serializes too and checks the result.

## WordPress output

The output is block markup: one comment-delimited core block per content block,
separated by a blank line. It goes in the post's `content` field as it is. The
title travels separately as `title`.

| Component | Core block |
| --- | --- |
| heading, paragraph, list, code | `heading`, `paragraph`, `list` with `list-item`, `code` |
| quote | `quote`, or `pullquote` when `style` is `pull` |
| callout | `group` with the class `is-style-callout is-callout-<tone>` and a paragraph inside |
| image, gallery, audio | `image`, `gallery` with nested `image`, `audio` |
| video, embed | `embed`, with `providerNameSlug` from the link's host |
| button | `buttons` with one `button` |
| divider | `separator` |
| html | `html`, or the original markup when it was imported from WordPress |

Things to know:

- Only core blocks are emitted, so the post opens in any block editor with no
  plugin. The callout's look depends on the theme styling those two classes;
  without it the callout is a plain group.
- Embeds are `core/embed` blocks holding only the link. WordPress turns the
  link into the player through its own oEmbed list. No `<script>` tag is ever
  written. Whether a provider renders is up to the site: Instagram, for
  example, needs a plugin on current WordPress, and until then shows the link.
- Media must be uploaded first, in the publish step. The validator refuses
  `--target wordpress` while an image or audio `src` is still a local file.
  See `media.md`. An image link that already works is written as it is.
- `mediaId` becomes the block's `id` and the `wp-image-<id>` class, which lets
  WordPress serve responsive sizes.

## Astro output

The output is a whole `.mdx` file: frontmatter, then one Markdown block per
content block, separated by a blank line.

- Frontmatter is `title` plus every key in `meta`, each written as a JSON value
  (which is valid YAML): `pubDate: "2026-03-01"`, `tags: ["soil","beds"]`. Put
  whatever the collection's schema requires into `meta` before serializing;
  `publishing-content` checks required fields against `cms-publish.json`.
- Images are Markdown images. A local `src` stays a relative path, so copy the
  file beside the post or into the collection's assets folder (see `media.md`).
- Video and embed blocks are plain Markdown links by default.
- Audio is an `<audio>` element. `html` blocks pass through unchanged, so
  imported JSX and tables survive.
- Text is escaped for MDX: `{`, `}`, `<` and `>` in prose cannot break the
  build.
- A code block that itself contains a ` ``` ` line is refused by the validator.

The file needs the site's MDX integration (`@astrojs/mdx`). For a `.md`
collection, the same output works when the post has no audio block, no site
components and no raw JSX.

## Site components for Astro

```bash
node scripts/serialize.mjs --detect path/to/astro/site
```

This prints what the site offers: whether `@astrojs/mdx` is installed, its
packages, and the files in `src/components/`. Pass the same folder as
`--site` when serializing. A video or embed block then uses a component instead
of a plain link when three things are true: the site has the MDX integration,
the site has the package named in the component manifest's `siteComponents`
(`astro-embed` for the first set), and that package covers the link's
provider. The import line is added under the frontmatter. Everything else
stays a plain link.

## Importing an existing post

```bash
node scripts/import.mjs old-post.md -o content.json
```

```bash
node scripts/import.mjs exported-post.html --format wordpress --title "Old post" -o content.json
```

- **Markdown or MDX** is read by headings, paragraphs, lists, block quotes,
  images, fenced code, dividers and links. Frontmatter becomes `title` and
  `meta`. A first-level heading becomes the title when there is none.
- **WordPress block markup** is read block by block. A block converts only when
  it is one the serializer could have written: a core block with no extra
  styling attributes.
- **Anything else becomes a raw `html` block and is never dropped.** That
  covers tables, JSX, nested lists, third-party blocks, columns, styled
  paragraphs and classic (non-block) content. The author can leave it, move
  it, or replace it.

Importing and then serializing gives back equivalent output. Whitespace can
differ, and Markdown comes back in one canonical style: `-` for bullets, `1.`
for every numbered item, `*` for emphasis, and JSON-quoted frontmatter values.
Tell the author how many blocks were kept as raw HTML; the importer prints the
count.

## The target contract

A target is:

1. A name in `TARGETS` in `scripts/content-model.mjs`.
2. One template per component, named in `TEMPLATE_FILES` there
   (`wordpress.html`, `astro.mdx`). The file extension sets the escaping.
3. A wrapper in `scripts/serialize.mjs` that joins the rendered blocks and adds
   whatever surrounds them (frontmatter for Astro, nothing for WordPress).
4. Checks in `scripts/validate-content.mjs`: what the target cannot take
   (`checkTarget`) and whether the output is well formed (`checkOutput`).
5. A template for the built-in `html` block in `content-model.mjs`.

## Adding a target

For a target whose body is text (Hugo shortcodes, Ghost HTML cards), add the
five pieces above and one template to each component folder. For a target whose
body is structured JSON (Sanity Portable Text, Lexical), templates do not fit:
write the wrapper to build the JSON from each block's fields directly and keep
the same checks. In both cases add self-test cases and round-trip the
all-components fixture before trusting it.
