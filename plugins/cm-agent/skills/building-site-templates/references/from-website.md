# Building a template from a live page

Use this when the site has no design system artifact and no local stylesheet
or tokens, or when the author points at a page and says "make it look like
this". A browser's computed styles are what actually renders. A plain fetch
returns raw CSS, which is not, so never parse the site's stylesheets by hand.

## Pick the page

Open a **real post**, not the home page, an archive or a landing page. Only
a post has the article body the composer imitates. If the author gave the
home page, ask for a link to any one post.

## Run the script

Open the post in a browser you can run JavaScript in: the built-in browser,
Claude in Chrome, Playwright, or any browser's JavaScript tool. Paste the
script below as one expression. It returns JSON. Save it as
`site-extract.json` beside `cms-publish.json`; it is an input, not part of
the template.

The script reads only inside the article container. The one exception is the
background colour: when the container is transparent, it walks up to the
first ancestor that paints one, because that is the colour behind the text.
It never reads the header, navigation, footer, sidebar or logo.

```js
(() => {
  const textLen = (el) => (el.innerText || '').trim().length;
  // 1. The article container: article, main, [role=main], then the largest text block.
  const candidates = [...document.querySelectorAll('article, main, [role=main]')]
    .filter((el) => !el.closest('header, nav, footer, aside') && textLen(el) > 200);
  let container = candidates.sort((a, b) => textLen(b) - textLen(a))[0];
  if (container) {
    // Prefer the innermost article inside a main, so the post title area is not lost.
    const inner = container.querySelector('article');
    if (inner && textLen(inner) > textLen(container) * 0.6) container = inner;
  } else {
    let best = null;
    for (const el of document.querySelectorAll('div, section')) {
      if (el.closest('header, nav, footer, aside')) continue;
      const ps = el.querySelectorAll(':scope > p').length;
      if (ps >= 2 && (!best || textLen(el) > textLen(best))) best = el;
    }
    container = best;
  }
  if (!container) return JSON.stringify({ error: 'No article container found. Open a single post.' });

  const PROPS = [
    'color', 'backgroundColor', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle',
    'lineHeight', 'letterSpacing', 'textTransform', 'textDecorationLine',
    'marginTop', 'marginBottom', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderTopStyle', 'borderTopColor',
    'borderLeftWidth', 'borderLeftStyle', 'borderLeftColor', 'borderRadius',
    'maxWidth', 'width',
  ];
  const read = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of PROPS) out[p] = cs[p];
    return out;
  };
  // A post's own <header> (its title) counts as content; nav, footer and aside never do.
  const inside = (sel) => [...container.querySelectorAll(sel)]
    .find((el) => !el.closest('nav, footer, aside')) ?? null;
  // 2. The first element of each contract role inside the container.
  const roles = {
    h1: inside('h1'), h2: inside('h2'), h3: inside('h3'),
    paragraph: inside('p'),
    link: inside('p a:not([class*=button]):not([class*=btn])'),
    list: inside('ul, ol'),
    quote: inside('blockquote'),
    callout: inside('.callout, [role=note], .notice, .alert, .wp-block-group.has-background'),
    image: inside('figure img, img'),
    caption: inside('figcaption'),
    button: inside('.wp-block-button__link, .button, .btn, a[role=button], button'),
    divider: inside('hr'),
    code: inside('pre'),
  };
  const result = { source: { kind: 'website', ref: location.href }, container: read(container), roles: {} };
  for (const [name, el] of Object.entries(roles)) result.roles[name] = read(el);

  // The background behind the text: the container's, or the nearest ancestor's that paints one.
  let bgEl = container;
  const clear = (c) => c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
  while (bgEl && clear(getComputedStyle(bgEl).backgroundColor)) bgEl = bgEl.parentElement;
  result.container.backgroundColor = bgEl ? getComputedStyle(bgEl).backgroundColor : 'rgb(255, 255, 255)';
  result.container.contentWidth = Math.round(container.getBoundingClientRect().width
    - parseFloat(getComputedStyle(container).paddingLeft) - parseFloat(getComputedStyle(container).paddingRight));

  // Google Fonts stylesheets on the page; the builder keeps only the families the article uses.
  result.fonts = [...document.querySelectorAll('link[rel~=stylesheet][href*="fonts.googleapis.com"]')]
    .map((l) => ({ href: l.href }));
  return JSON.stringify(result, null, 2);
})()
```

## What comes back

```json
{
  "source": { "kind": "website", "ref": "https://example.com/blog/a-post" },
  "container": { "color": "rgb(43, 43, 43)", "fontFamily": "Merriweather, Georgia, serif", "...": "...",
                 "backgroundColor": "rgb(253, 251, 247)", "contentWidth": 640 },
  "roles": { "h1": { "...": "..." }, "paragraph": { "...": "..." }, "callout": null },
  "fonts": [{ "href": "https://fonts.googleapis.com/css2?family=Merriweather..." }]
}
```

A role that is `null` was not on the page. The builder gives that component
neutral values from the tokens and lists it under `unstyled` in
`template.json`. If a role you expected is `null` (the site has buttons, but
not in this post), open a post that has one and merge that role in, rather
than guessing a value.

## Check before building

- `container.fontFamily` and `container.color` should be the article's, not
  the site's header or navigation. If they look like the menu, the script
  found the wrong container: pass it the right one by replacing the first
  lines with `let container = document.querySelector('<selector>');`.
- No value should come from the header, navigation, footer or sidebar.

Then build:

```bash
node scripts/build-template.mjs site-extract.json --owner own
```
