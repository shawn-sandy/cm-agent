# Components

A component is a kind of block the author can place: a heading, an image, an
embed. Each one is a folder of data under `assets/components/<name>/`. Adding a
component means adding one folder. No script changes.

## Contents

- The first set
- A component folder
- The manifest
- Support
- Field types
- Templates
- Adding a component

## The first set

`heading`, `paragraph`, `list`, `quote`, `callout`, `image`, `gallery`, `video`
(YouTube or Vimeo), `audio`, `embed` (Instagram, X, TikTok, Bluesky), `button`,
`divider` and `code`.

`html` is not in this list. It is a built-in type for raw markup that the
importer uses when it meets something it does not recognise. Do not offer it to
the author as a component.

## A component folder

```text
assets/components/image/
  component.json   the manifest: fields, questions, validation
  preview.html     how the block looks in the preview
  wordpress.html   WordPress block markup
  astro.mdx        Astro MDX
  astro.site.mdx   optional: MDX that uses a component the site already has
```

## The manifest

```json
{
  "name": "image",
  "label": "Image",
  "aliases": ["photo", "picture", "pic", "screenshot"],
  "support": { "wordpress": "native", "astro": "native" },
  "fields": [
    { "name": "src", "type": "media", "required": true, "ask": "Which image? Attach a file or give its URL." },
    { "name": "alt", "type": "string", "required": true, "requiredUnless": "decorative", "ask": "Describe the image for someone who cannot see it, or say it is decorative." },
    { "name": "decorative", "type": "boolean" },
    { "name": "caption", "type": "inline" }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `name` | The block `type`. Must equal the folder name. |
| `label` | The name shown in the preview. |
| `aliases` | Words the author might say for it ("photo", "IG post"). |
| `support` | One entry per target: `native`, `fallback-<how>` or `unsupported`. See "Support" below. |
| `fields[].name`, `type` | The field and its type, from the table below. |
| `fields[].required` | The block is invalid without it. |
| `fields[].requiredUnless` | Names a boolean field that waives `required` when true. |
| `fields[].ask` | The question to put to the author when the field is missing. **Ask only for fields that have an `ask` and are still empty.** A field with no `ask` is set only when the author mentions it. |
| `fields[].default` | Used by templates when the field is absent. |
| `fields[].values` | The allowed values of an `enum`. |
| `fields[].pattern` | For a `string`: a regular expression the value must match, such as the code block's `language`. |
| `fields[].hosts` | For a `url`: an object of allowed host to provider slug, such as `{ "youtu.be": "youtube" }`. Hosts are matched without `www.`. |
| `fields[].fields` | For `items`: the fields of each item. |
| `siteComponents` | Optional. `{ "package": "astro-embed", "imports": { "youtube": "YouTube" } }` maps a provider to a component from a package the Astro site may have. |

## Support

`support` says how faithfully each target can publish the component:

| Value | Meaning |
| --- | --- |
| `native` | The target has this component. It publishes as composed. |
| `fallback-<how>` | It publishes as something simpler, named by `<how>`: a gallery on Astro is `fallback-images`, an embed is `fallback-link`. |
| `unsupported` | The target cannot take it at all. |

`validate-content.mjs` prints a `WARN` line for every block that is not
`native` on the document's target (or `--target`). It is a warning while the
author composes, never an error.

A site can know better than the manifest. When `cms-sync.json` sits beside
`content.json` or in the working folder (or is named with `--sync`), its
`capabilities` table wins, keyed by component name:

```json
{ "capabilities": { "embed": "native", "gallery": "unsupported" } }
```

A component with no entry for a target is treated as `native`.

## Field types

| Type | Holds |
| --- | --- |
| `string` | One line of plain text. |
| `text` | Plain text that may run over several lines, such as code. |
| `inline` | Text with `<a>`, `<strong>`, `<em>`, `<code>` and `<br>` only. |
| `number`, `boolean` | As named. |
| `enum` | One of `values`. |
| `url` | An `http` or `https` link, limited to `hosts` when given. |
| `media` | A local file path (relative to `content.json`) or a media URL. No spaces, brackets, braces, quotes or backticks. |
| `list` | An array of `inline` strings. |
| `items` | An array of objects, each with the nested `fields`. |

## Templates

Each template is a small Mustache subset with no other logic.

| Tag | Does |
| --- | --- |
| `{{field}}` | The value, escaped for the template: HTML in `preview.html` and `wordpress.html`, MDX in `astro.mdx`. |
| `{{{field}}}` | The value as it is. Use it for `inline` fields in HTML templates (they arrive already made safe) and for URLs in Markdown link targets. |
| `{{#field}}…{{/field}}` | Renders when the field has a value. For a `list` or `items` field it repeats once per item; inside, `{{.}}` is the item, or use the item's own field names. |
| `{{^field}}…{{/field}}` | Renders when the field is empty or false. |
| `{{json field}}` | The value as JSON, safe inside a WordPress block comment or a JSX expression. |
| `{{md field}}` | An `inline` field converted to Markdown. |
| `{{link field}}` | A URL or path made safe as a Markdown link target. Use it, never `{{{field}}}`, inside `](…)`. |
| `{{fence field}}` | A run of backticks longer than any in the field, to open and close a code fence around it. |

A section tag alone on its line leaves no blank line behind. Templates also see
some derived values:

- `<enum>_<value>` is true for the chosen value, so `{{#style_pull}}` works.
- `<url>Provider` is the provider slug from `hosts`, and
  `<url>Provider_<slug>` is true for it.

Rules for each target:

- **`preview.html`** must load nothing itself: no remote `src` or `href` written
  into the template, no scripts.
  Show embeds and videos as a placeholder card with the link as text. Put the
  component's class from the site template contract on its outer element
  (`cm-image` on the image's `figure`, `cm-quote` on the `blockquote`), so a
  site template can style it. The classes are listed in
  `building-site-templates`; a new component uses `cm-<name>`.
- **`wordpress.html`** must be core block markup exactly as the block editor
  saves it, or the editor will flag the block as invalid. Use `core/embed` for
  embeds, never a `<script>` tag. Write the attribute comment with
  `{{json field}}` for any text value.
- **`astro.mdx`** must be plain Markdown or MDX that needs no site component.
  Put the component version in `astro.site.mdx`.

## Adding a component

1. Create `assets/components/<name>/component.json` with `name`, `label`,
   `aliases`, `support` and `fields`. Give an `ask` only to the fields the
   author must be asked for.
2. Add `preview.html`, `wordpress.html` and `astro.mdx` beside it.
3. Write a one-block document that uses it and run:

   ```bash
   node scripts/validate-content.mjs my-test.json --target wordpress
   ```

4. Render it and look at the result:

   ```bash
   node scripts/render-preview.mjs my-test.json -o preview.html
   ```

5. For WordPress, paste the output of
   `node scripts/serialize.mjs my-test.json --target wordpress` into the block
   editor's code editor view and confirm there is no "unexpected or invalid
   content" warning.

Worked example, a `spoiler` component:

```json
{
  "name": "spoiler",
  "label": "Spoiler",
  "aliases": ["hidden text", "reveal"],
  "fields": [
    { "name": "summary", "type": "string", "required": true, "ask": "What should the closed spoiler say?" },
    { "name": "text", "type": "inline", "required": true, "ask": "What does it reveal?" }
  ]
}
```

```html
<details><summary>{{summary}}</summary><p>{{{text}}}</p></details>
```

That one line serves as `preview.html`. Wrapped in
`<!-- wp:details -->…<!-- /wp:details -->` with the markup the editor saves, it
is `wordpress.html`; and `<details><summary>{{summary}}</summary>{{md text}}</details>`
is `astro.mdx`.
