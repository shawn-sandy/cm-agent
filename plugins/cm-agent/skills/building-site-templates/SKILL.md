---
name: building-site-templates
description: Builds a cms-template/ folder that styles the composer's preview like the content area of the site a post will publish to (its colours, type, spacing, links, quotes and image treatment, never its header, navigation or footer), from a claude.ai Design System, the site's own stylesheets or theme.json, or a live post read in a browser, then validates it and shows a sample for approval. Use once per site, not per post, when the author wants to compose in the site's own look, when a project has no cms-template/, or when the site's design has changed.
license: MIT
compatibility: Requires Node 18+ to run the bundled scripts
metadata:
  author: shawn-sandy
  version: "0.1.0"
allowed-tools: Read Write Edit Glob Grep Bash(node:*) Bash(ls:*)
---

# Building a site template

A site template makes the composer's preview look like the site's **content
area**: the body text, headings, links, lists, quotes, callouts, buttons,
code, captions, images and the content width. It never copies the header,
navigation, footer, logos or site images. It affects the preview only; the
live theme styles the published post.

The template is built **once per site** and reused by every post. It is
written to `cms-template/` beside `cms-publish.json` and committed with the
project, since it holds no secrets and teammates should compose in the same
look. The format, the class contract and every token are in
[references/template-format.md](references/template-format.md).

## Workflow

```
Template Progress:
- [ ] Step 1: Ask whose site it is
- [ ] Step 2: Pick the source
- [ ] Step 3: Extract the styles
- [ ] Step 4: Build and validate
- [ ] Step 5: Render the sample and show it
- [ ] Step 6: Revise on feedback
- [ ] Step 7: Save once approved
```

**Step 1: Ask whose site it is.** Ask once: "Is this your own site, a
client's, or someone else's?" Record the answer as `own`, `client` or
`other` and pass it to the builder with `--owner`. The answer never blocks
the run: what to copy is the author's call. If it is `other`, say once that
the Claude artifact server may refuse to publish a page that imitates a real
organization, and that a local preview file has no such limit. Then carry on.

If `cms-template/` already exists, say so and ask before replacing it. Only a
yes lets you rebuild with `--force`.

**Step 2: Pick the source.** Take the one the author names. Otherwise use the
first that exists, in order of fidelity:

1. A claude.ai Design System artifact for this brand:
   [references/from-design-system.md](references/from-design-system.md).
2. The site's own stylesheets or tokens in the project (CSS custom
   properties, `theme.json`, a Tailwind config, `DESIGN.md`):
   [references/from-stylesheets.md](references/from-stylesheets.md).
3. On WordPress, the `styles` block of `cms-sync.json`, when that file exists:
   also [references/from-stylesheets.md](references/from-stylesheets.md).
4. A live post read in a browser:
   [references/from-website.md](references/from-website.md).

Say which source you are using and why, in one line.

**Step 3: Extract the styles.** Follow the matching reference. Sources 1 to 3
produce a token map (below) saved as `site-tokens.json`; a live page produces
the browser script's JSON saved as `site-extract.json`. Both sit beside
`cms-publish.json` and are inputs, not part of the template.

**Step 4: Build and validate.**

```bash
node scripts/build-template.mjs site-tokens.json --owner own
```

The builder writes `cms-template/`, validates it and prints notes: fonts
that cannot load in an artifact (with the fallback used), components the
source had no styles for, and tokens it had to default. Exit 1 means the
template has errors; fix the input and rebuild. To validate on its own:

```bash
node scripts/validate-template.mjs cms-template
```

Errors name the file and the rule (`shell.html: page chrome <nav> is not
allowed (rule: no-chrome)`). A body-text contrast under 4.5:1 is a warning,
not an error: the template must match the site. Tell the author the measured
ratio.

**Step 5: Render the sample and show it.**

```bash
node scripts/render-sample.mjs cms-template --out sample-preview.html
```

`sample-preview.html` shows one of every composer component in the
template's styles, with a note naming any substituted font or unstyled
component. It loads nothing except Google Fonts stylesheets.

- **In Claude:** publish `sample-preview.html` as an artifact and give the
  link. On every revision, republish to the **same** artifact so the author
  watches one page change.
- **Elsewhere** (ChatGPT, other agents): open or attach the local
  `sample-preview.html`, and regenerate the same file on each revision.

**Step 6: Revise on feedback.** The author speaks in plain words: "headings
are too big", "links should be the brand green", "the quote needs a thicker
rule". Change the token map, not the generated files. For a live page,
change the matching value in `site-extract.json` instead: a hex value is
accepted (`roles.link.color` for links, `roles.h2.fontSize` for headings).
Then repeat steps 4 and 5 with `--force`. Name exactly what
changed ("`--cm-link` is now #2e7d32"). If the request names a colour or
size you do not know, ask for the value rather than guessing.

**Step 7: Save once approved.** When the author says it looks right, the
template is already in `cms-template/`. Run the validator one last time and
report its result. Suggest committing `cms-template/` with the project.
`sample-preview.html`, `site-tokens.json` and `site-extract.json` can be
deleted or kept; they are not read by the composer.

## The token map

The input the builder takes from any source except a live page:

```json
{
  "source": { "kind": "stylesheets", "ref": "src/styles/global.css" },
  "tokens": {
    "text": "#1f2933", "background": "#ffffff", "link": "#1d4ed8",
    "accent": "#c2410c", "rule": "#e4e7eb",
    "font-body": "'Lora', Georgia, serif", "font-heading": "'Inter', system-ui, sans-serif",
    "size-body": "1.125rem", "size-h1": "2.25rem", "size-h2": "1.625rem", "size-h3": "1.3125rem",
    "line-height": "1.65", "content-width": "65ch", "block-space": "1.5rem"
  },
  "components": {
    "quote": { "border-left": "3px solid #c2410c", "font-style": "italic" },
    "button": { "border-radius": "999px" }
  },
  "fonts": [
    { "family": "Lora", "href": "https://fonts.googleapis.com/css2?family=Lora&display=swap" },
    { "family": "Brand Mono" }
  ],
  "unstyled": ["callout"]
}
```

- `source.kind` is `design-system`, `stylesheets` or `cms-sync`.
- `tokens` uses the template's token names without the `--cm-` prefix. Any
  required token left out is defaulted and listed in `template.json`.
  Optional tokens: `heading`, `muted`, `on-accent`, `font-mono`,
  `code-background`, `size-small`, `radius`.
- `components` holds CSS declarations per component, for details that are
  not tokens. Keys: `heading`, `paragraph`, `link`, `list`, `quote`,
  `callout`, `image`, `button`, `divider`, `code`.
- `fonts` gives a Google Fonts `href` where there is one. A family with no
  `href` is shown in its fallback, and the sample says so.
- `unstyled` lists components the source had no styles for.

## Rules

- Copy the content area only. Never copy a header, navigation, footer,
  sidebar, logo or site image, and never write a rule that targets one. The
  validator rejects them.
- Exact values only. Never estimate a colour, size or width the source does
  not give; leave it out and let the builder default it, then say so.
- No remote assets. A template never links a site's images, and the only
  remote URLs allowed are the font hosts in `template-format.md`.
- Never copy font files from a site the author does not own.
- The template never reaches the CMS: serializers do not emit its CSS.
