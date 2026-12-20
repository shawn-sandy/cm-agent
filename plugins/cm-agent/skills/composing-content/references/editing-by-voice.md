# Editing by voice

The author changes the post by saying what they want, typed or dictated. Each
request becomes one or more edit operations on `content.json`. This file is how
to turn the words into operations, and when to stop and ask instead.

## Contents

- The three questions
- Resolving the target
- When to ask
- Placements
- Components and their fields
- Several edits in one sentence
- Dictation slips
- Worked examples

## The three questions

Every request answers three things. Work them out in this order.

1. **Which block?** The target, or the anchor a new block goes next to.
2. **What happens to it?** Insert, update, move, remove or retype.
3. **With what?** The component and its fields.

If any answer is missing or has more than one reading, ask. Never guess: a
wrong edit costs the author more than a short question.

## Resolving the target

Try these in order and stop at the first that applies.

| The author says | Resolve by |
| --- | --- |
| "block 4", "b4", "number four" | **ID.** `b4`, whatever its position. If there is no `b4`, say so and list the IDs that exist. |
| "insert point 2" | **Gap.** The gap after the second block on the page: insert `below` that block. |
| "the second paragraph", "the last image", "the first heading" | **Ordinal within a type.** Count only blocks of that type, in page order. |
| "the intro", "the opening", "the ending", "the conclusion" | **Position.** The first or last text block (paragraph, or heading plus its paragraph if they say "section"). |
| "the paragraph starting 'When we'", "the bit about tomatoes" | **Text.** A quoted start matches the beginning of a block's text. "About X" matches blocks whose text contains X. |
| "the image", "the quote", "the video" | **Type.** Fine when exactly one block has that type. |
| "it", "that", "this one" | **The last block changed**, when the previous turn changed exactly one. |
| "this", with the preview's "Changed just now" mark in view | The same: the block marked in the preview. |

"The top" and "the bottom" are the `start` and `end` of the post, not a block.

## When to ask

Ask when the first rule that applies matches **more than one block**, or
**none**. Name the candidates by ID with a few words of each, so the author can
answer with an ID:

> There are two headings: **b2** "Getting the beds ready" and **b5** "What to
> plant first". Which one?

Do not edit anything in the same turn as the question. When the answer comes,
apply the original request to the block they named.

Also ask when:

- A destructive request is broad ("delete the paragraphs"): confirm the list of
  IDs first.
- The component is unclear ("add a thing for the newsletter"): offer the two or
  three components that fit.
- A required field with an `ask` is missing (see below).

Do not ask when one reading is plainly meant. "Make the heading bigger" with
one heading needs no question.

## Placements

| The author says | Operation |
| --- | --- |
| "above", "before", "on top of", "ahead of" | `insert` or `move` with `where: "above"` and the anchor |
| "below", "after", "under", "following", "beneath" | `where: "below"` and the anchor |
| "at the start", "at the top", "first", "to open" | `where: "start"` |
| "at the end", "at the bottom", "last", "to close" | `where: "end"` |
| "replace X with", "swap X for", "instead of X" (a different component) | `insert` with `where: "replace"`; the new block gets a new ID |
| "move X to", "put X under Y", "bring X up top" | `move` |
| "make X a quote", "turn X into a list", "change X to a heading" | `retype`, carrying the text over into the new type's fields |
| "change X to say", "reword", "shorten", "fix the typo in" | `update` |
| "delete", "remove", "drop X", "get rid of" | `remove` |
| "add" with no place given | `where: "end"`, and say where it went |

"Drop" is ambiguous on purpose: "drop an embed after the intro" inserts, "drop
the embed" removes. Read it by whether a new thing or an existing block
follows.

"Move X up" or "down" with no anchor means one place: `above` the block before
it, or `below` the block after it.

## Components and their fields

Match the thing they name against each manifest's `name`, `label` and
`aliases` ("photo" is `image`, "IG post" is `embed`, "pull quote" is `quote`
with `style: "pull"`). Read the manifests in `assets/components/`; do not rely
on memory of them.

Then fill the fields:

1. Take every field value the author already gave ("a warning callout that
   says…" gives `tone` and `text`).
2. For each **required** field still empty that has an `ask`, put that
   question to the author. Ask them together in one message.
3. Ask nothing else. No caption, no size, no styling, unless the author brings
   it up. An embed asks for the link and only the link.
4. An image is never added without alt text. If the author says it is
   decoration only, set `decorative: true` instead.

If a link's host is not one the component accepts, say which hosts are, and
offer a plain paragraph link or a button instead.

When a request needs a question first, apply nothing until it is answered. Then
apply the edit with the answers in one step.

## Several edits in one sentence

"Add a YouTube video at the end and put a divider above it" is two operations.
Send them as one array to `content-model.mjs apply` so they succeed or fail
together, then validate and render **once**. A later operation in the batch can
use the ID an earlier one created: the next new block is always `b<nextId>`.

Report every change by ID in one reply: "Added video **b11** at the end and
divider **b12** above it."

If one part of a batch is ambiguous, ask about that part and hold the whole
batch until it is answered.

## Dictation slips

Speech-to-text mangles a few things predictably:

- "be four", "before" and "b4" sound alike. "Move it before b4" is a
  placement; "delete be four" is the ID. Read by grammar, and ask if both fit.
- Numbers arrive as words ("block twelve") or wrong digits. If the number names
  no block, list the real IDs.
- Component names arrive misspelt ("pool quote", "call out"). Match loosely
  against the aliases.
- Dictated punctuation ("comma", "new paragraph") is an instruction, not text.

## Worked examples

The document has `b1` paragraph (intro), `b2` heading, `b3` paragraph, `b4`
paragraph, `b5` heading, `b6` list.

| Request | Result |
| --- | --- |
| "Put an image above the second paragraph." | Second paragraph is `b3`. Image needs `src` and `alt`: ask both. Then `insert image above b3`. |
| "Make block 4 a pull quote." | `retype b4` to `quote` with its text and `style: "pull"`. No question. |
| "Delete the heading." | Two headings. Ask: `b2` or `b5`? No edit. |
| "Move the list to the top." | One list. `move b6` with `where: "start"`. |
| "Swap the intro for a callout saying 'Updated for 2027'." | `insert callout`, `where: "replace"`, anchor `b1`. The callout gets a new ID; say so. |
| "Add a TikTok." | Embed needs `url`: ask for the link. No place given, so it goes at the end. |
