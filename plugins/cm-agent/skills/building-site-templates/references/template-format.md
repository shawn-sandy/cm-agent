# The cms-template/ format

A site template is a folder of four plain files, written once per site beside
`cms-publish.json` and committed with the project. It holds no secrets.
Teammates and the composer read the same files.

```
cms-template/
├── tokens.css       CSS custom properties (the --cm-* tokens below)
├── components.css   one rule set per contract class
├── shell.html       a bare content container, no page chrome
└── template.json    where the styles came from, fonts, ownership, gaps
```

The template styles the **preview only**. Serializers never emit its CSS,
because the live theme styles the published post.

## The class contract

Every composer component is marked up with exactly one of these classes. A
template targets the contract, never the composer's internals.

| Class | Component | Typical element |
|---|---|---|
| `.cm-content` | the container every block sits in | `div` in `shell.html` |
| `.cm-heading` | heading | `h1`, `h2`, `h3` |
| `.cm-paragraph` | paragraph | `p` |
| `.cm-list` | list | `ul`, `ol` |
| `.cm-quote` | quote | `blockquote` (with an optional `cite`) |
| `.cm-callout` | callout | `div role="note"` |
| `.cm-image` | image | `figure` with `img` and `figcaption` |
| `.cm-gallery` | gallery | `figure` with several `img` and a `figcaption` |
| `.cm-video` | video | `figure` placeholder card |
| `.cm-audio` | audio | `figure` placeholder card |
| `.cm-embed` | embed | `figure` placeholder card |
| `.cm-button` | button | `a` |
| `.cm-divider` | divider | `hr` |
| `.cm-code` | code | `pre` with `code` |

Rules may reach inside a component (`.cm-image figcaption`, `.cm-content a`,
`h2.cm-heading`) but never target page chrome: `header`, `nav`, `footer` or
`aside` are rejected anywhere in `components.css` or `tokens.css`.

Video, audio and embeds render as placeholder cards in the preview, so the
page loads no third-party player or script.

## tokens.css

Custom properties on `:root`. Every value is a literal (hex or `rgb()` for
colours), so the validator can measure contrast.

Required:

| Token | Meaning |
|---|---|
| `--cm-text` | body text colour |
| `--cm-background` | content background colour |
| `--cm-link` | link colour |
| `--cm-accent` | accent: button fill, quote or callout rule |
| `--cm-rule` | divider and border colour |
| `--cm-font-body` | body font stack, ending in a generic family |
| `--cm-font-heading` | heading font stack, ending in a generic family |
| `--cm-size-body` | body text size |
| `--cm-size-h1`, `--cm-size-h2`, `--cm-size-h3` | the heading type scale |
| `--cm-line-height` | body line height, unitless |
| `--cm-content-width` | maximum width of the content column |
| `--cm-block-space` | vertical space between blocks |

Optional, with the fallback the builder uses when a source has none:
`--cm-heading` (heading colour; text), `--cm-muted` (captions; text),
`--cm-on-accent` (button text; `#ffffff`), `--cm-font-mono` (code;
`ui-monospace, monospace`), `--cm-code-background` (code; `#f5f5f5`),
`--cm-size-small` (captions; `0.875em`), `--cm-radius` (corners; `0`).

## shell.html

A bare container and one placeholder, nothing else:

```html
<div class="cm-content">
<!-- cm:blocks -->
</div>
```

The renderer replaces `<!-- cm:blocks -->` with the post's blocks. The shell
is exactly one `div`, `article`, `section` or `main` whose only attribute is a
`class` containing `cm-content`, holding only the placeholder. So it has no
`header`, `nav`, `footer` or `aside`, no logo and no site image.

## Remote URLs

A `url()`, `@import`, `src` or `href` in any template file must point inside
the template folder, at a `data:` URI, or at an allowed font host over HTTPS:

- `fonts.googleapis.com` and `fonts.gstatic.com`
- `cdnjs.cloudflare.com`
- `cdn.jsdelivr.net/npm/...`
- `unpkg.com`

These are the hosts a Claude artifact may load fonts from. A stylesheet from
anywhere else is inlined, and images ship as the artifact's own files.

Google Fonts stay a stylesheet link: the `href` is recorded in
`template.json` and the renderer emits it as `<link rel="stylesheet">`.
Every other web font (a licensed brand font, a self-hosted file) is named in
`template.json` with its fallback stack, and the sample page names the
substitution.

## template.json

```json
{
  "version": 1,
  "created": "2026-12-20",
  "source": { "kind": "website", "ref": "https://example.com/blog/a-post" },
  "owner": "own",
  "contentWidth": "42rem",
  "fonts": [
    { "family": "Merriweather", "source": "google",
      "href": "https://fonts.googleapis.com/css2?family=Merriweather&display=swap",
      "fallback": "Georgia, serif" },
    { "family": "Brand Sans", "source": "other",
      "fallback": "system-ui, sans-serif" }
  ],
  "unstyled": ["callout"],
  "defaulted": ["accent"]
}
```

| Field | Meaning |
|---|---|
| `version` | format version, `1` |
| `created` | ISO date the template was built |
| `source.kind` | `design-system`, `stylesheets`, `cms-sync` or `website` |
| `source.ref` | the artifact, file path or page URL the styles came from |
| `owner` | `own`, `client` or `other`: the author's answer to "whose site is this?" Recorded, never enforced. `unanswered` when the builder ran without `--owner` |
| `contentWidth` | the content column width, repeated for tools that size images (the composer's low-res preview copies) |
| `fonts[]` | each family the body, heading and code stacks start with: `source` is `google` (loads from its `href`), `system` (installed everywhere), `local` (a file inside the template folder) or `other` (a licensed or self-hosted font that cannot load in an artifact; the preview uses `fallback` and the sample names the substitution) |
| `unstyled[]` | components the source had no styles for; they use neutral values drawn from the tokens. Video, audio and embed are always placeholder cards drawn from the tokens, so they are never listed |
| `defaulted[]` | required tokens the source had no value for; the builder used a neutral default |

## Validation

```bash
node scripts/validate-template.mjs cms-template
```

Errors (exit 1), each naming the file and the rule:

- `required-file`: one of the four files is missing
- `template-json`: `template.json` is not a JSON object
- `required-token`: a required token is not defined
- `no-chrome`: `shell.html` contains page chrome, or a rule targets it
- `shell-container`: the shell is not one bare `.cm-content` container
  holding only the placeholder
- `no-remote-url`: a URL leaves the folder and is not an allowed font host,
  whether written in `url()`, `@import`, `image-set()` or bare; a font `href`
  in `template.json` must be HTTPS on an allowed font host
- `no-markup`: a CSS file contains `<` (it is inlined into a `<style>`
  element, so markup could escape it)
- `no-css-escape`: a CSS file contains a backslash escape, which could hide
  a URL from the checks; write characters literally

Warnings (exit 0):

- `contract-coverage`: a contract class has no rule, so it falls back to
  neutral values
- `contrast`: body text on the background measures under 4.5:1, computed from
  the token values with the WCAG relative-luminance formula. The template
  still matches the site, so this never rejects.
