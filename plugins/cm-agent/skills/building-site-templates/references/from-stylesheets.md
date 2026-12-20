# Building a template from local stylesheets

Use this when the site's code is in the project: an Astro, Eleventy, Hugo or
Next.js repo with its own CSS, a WordPress block theme with `theme.json`, a
Tailwind config, or a `DESIGN.md`. These beat a live page because the values
are exact and named. Read only what styles the **content area**.

## Find the content-area rules

1. Look for the stylesheet that styles a post body. Common names:
   `src/styles/global.css`, `src/styles/prose.css`, `assets/css/main.css`,
   `styles/globals.css`, a theme's `style.css`. Inside it, the content area is
   usually a class such as `.prose`, `.post-content`, `.entry-content`,
   `.article-body` or `.markdown`, or the `article` and `main` elements.
2. Read `:root` custom properties: they are the site's tokens, and the
   content-area rules usually reference them with `var()`.
3. Ignore every rule for `header`, `nav`, `footer`, `aside`, `.site-header`,
   menus, logos, cards on index pages, and any token whose name or comment
   says it is for chrome (`--nav-bg`, `--header-height`).

## Map to the template tokens

Resolve each `var()` to its literal value. Colours must end up as hex or
`rgb()` so the validator can measure contrast.

| Template token | Take it from |
|---|---|
| `text` | the content area's `color` |
| `background` | the content area's `background`, else the page `body`'s |
| `link` | `a` inside the content area |
| `accent` | the button fill, else the quote rule, else the brand colour |
| `rule` | `hr`'s border colour, else a border token |
| `font-body` | the content area's `font-family` |
| `font-heading` | the `h1`–`h3` `font-family` inside the content area |
| `size-body`, `size-h1`, `size-h2`, `size-h3` | the content area and its headings |
| `line-height` | the content area's line height, unitless |
| `content-width` | the content area's `max-width` (`65ch`, `42rem`) |
| `block-space` | the gap between blocks: a flow rule (`> * + *`), else a paragraph margin |
| optional `heading`, `muted`, `on-accent`, `font-mono`, `code-background`, `size-small`, `radius` | headings, captions, button text, `pre` |

Put source-specific details that are not tokens under `components`, keyed by
component, with CSS declarations: a quote's `border-left` and `font-style`, a
button's `padding` and `border-radius`, a heading's `letter-spacing`. The
keys the builder accepts are `heading`, `paragraph`, `link`, `list`, `quote`,
`callout`, `image`, `button`, `divider` and `code`.

List under `unstyled` every component the stylesheet has no rule for (no
`blockquote` rule: `quote`).

## Fonts

- A Google Fonts `@import` or `<link>`: record one `fonts` entry per family
  with that `href` (a URL holding several `family=` parameters may be given
  to each). The builder keeps it as a stylesheet link.
- A font loaded with `@font-face` from the site's own files, Typekit or any
  other host: record the family with no `href`. It cannot load in an
  artifact, so the builder writes its fallback and the sample names the
  substitution. Never copy font files from a site the author does not own.

## Per source

- **CSS with custom properties** (Astro, Eleventy, plain sites): as above.
- **`theme.json`** (WordPress block themes): `settings.color.palette`,
  `settings.typography.fontFamilies` and `fontSizes`,
  `settings.layout.contentSize` (the content width), and
  `styles.color`, `styles.typography`, `styles.spacing.blockGap` and
  `styles.elements` (`link`, `h1`–`h3`, `button`). Resolve
  `var:preset|color|slug` and `var(--wp--preset--color--slug)` to the
  palette value.
- **`cms-sync.json`** (WordPress, when the CMS sync wrote one): its
  `styles.tokens` holds only the theme's content-area values (palette, font
  families and sizes, spacing, block element styles), read from the same
  `theme.json` and saved global styles. Map them as for `theme.json` above,
  and set `source.kind` to `cms-sync` with `styles.source` as the `ref`. It
  is never required: with no file, read `theme.json` or the live page
  instead.
- **Tailwind**: `theme.extend.colors`, `fontFamily`, `fontSize`, and the
  `typography` plugin's `css` block for `prose` if the site uses it. The
  prose block is the content area.
- **`DESIGN.md`**: take named values (colours, type scale, measure) exactly
  as written. Never estimate a value the file does not state; leave it out
  and let the builder default it.

## The token map

Save it as `site-tokens.json` beside `cms-publish.json`, in the token-map
shape `SKILL.md` gives, with `"source": { "kind": "stylesheets", "ref": "<file>" }`.
Then build:

```bash
node scripts/build-template.mjs site-tokens.json --owner own
```

Check that `--cm-text` in the new `tokens.css` is exactly the source's body
text value.
