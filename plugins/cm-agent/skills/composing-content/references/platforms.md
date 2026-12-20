# Showing the preview on each platform

The preview is always the same thing: one self-contained HTML page made by
`scripts/render-preview.mjs`. What changes by platform is how the author gets
to see it. The rule everywhere: **one preview per post, updated in place.**
Never leave a trail of copies.

## Contents

- What the page needs from a host
- Claude
- ChatGPT
- Coding agents and terminals
- Anywhere else
- If the preview cannot be shown

## What the page needs from a host

Nothing. It has no scripts and no links that load. Local images are inlined,
from their low-res copies in `media/preview/` when those exist (see
`media.md`). It works offline, inside a sandboxed frame, and when printed.

Two things can reach the network, and only these:

- With `--template`, web fonts the site template names on an allowed font
  host. Without a template there are none.
- An image given as a link (a CDN URL) with no preview copy. A browser loads
  it; a Claude artifact cannot, so save the copy.

Without a template the page follows the viewer's light or dark setting. With
one it uses the site's own colours. `--no-overlay` shows the post without ID
badges or insertion points, as a reader will see it. Do not add a
script, a stylesheet link or a tracker to make it "nicer" on one platform; that
would break it on the others.

## Claude

Publish the page as an **artifact**, once, at the first render. Keep the
artifact's identifier for the rest of the session.

After every edit, render again and **update that same artifact** with the new
page. Do not create a second artifact, and do not paste the HTML into the chat.
The author watches one page change.

- Where an artifact tool takes whole-page content, send the new page as the new
  version of the same artifact.
- Where artifacts are created by writing a file, write to the same file path
  each time.
- If the session has no artifact tool at all, use the file route under "Coding
  agents and terminals".

Give the artifact a stable title, such as "Preview: Spring garden notes", and
do not rename it between edits.

## ChatGPT

Write the page to a single file, `preview.html`, and show that file: in a
canvas where one is available, otherwise as a file the author opens.

After every edit, regenerate **the same `preview.html`** and show it again. One
file, overwritten each time. Keep `content.json` beside it; that is the real
state, and the preview can always be rebuilt from it.

If the environment cannot run Node, see "If the preview cannot be shown".

## Coding agents and terminals

In Claude Code, Codex, Cursor and similar, write `preview.html` next to
`content.json` and overwrite it on each edit:

```bash
node scripts/render-preview.mjs content.json --diff content.prev.json -o preview.html
```

Open it for the author once, with whatever the host offers (a browser pane, a
preview tab, or the path to open). After later edits say that the same file
was updated; most hosts reload it.

## Anywhere else

Any agent that can run Node and show or hand over a file can use the file
route. Any agent that can run Node but show nothing can still do the edit loop:
report each change by block ID and offer `preview.html` as a download at the
end.

## If the preview cannot be shown

When no script can run or no file can be shown, say so plainly and fall back to
a text outline after each edit, one line per block:

```text
b1  paragraph  The first warm week always arrives…
b9  embed      instagram.com/p/…
b2  heading    Getting the beds ready
```

Mark the changed lines. The edit rules and the confirmations are the same. Do
not hand-write an imitation of the preview page.
