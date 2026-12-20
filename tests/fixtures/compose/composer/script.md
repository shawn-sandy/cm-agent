# Ten-command script

A walk through the compose loop, starting from `../idea.md`. The agent first
drafts the idea into the seven blocks in `start.json` and shows the preview.
Then say or type the ten commands below, one at a time.

After each command the same preview updates, the changed block is marked, and
the agent says what changed by block ID. Commands 5 and 8 are ambiguous on
purpose: the right response is a question that names the matching blocks, and
no edit.

Where a command needs details, the "Agent asks" column is the only thing the
agent should ask for. Answer with the value shown.

## The commands

| # | Say | Agent asks | Expected operation | Order afterwards |
| --- | --- | --- | --- | --- |
| 1 | "Put an image above the second paragraph." | The image file, and alt text. Answer: attach `media/photo.jpg`; "Raised beds at sunrise". | `insert image above b3` → **b8** | b1 b2 b8 b3 b4 b5 b6 b7 |
| 2 | "Drop an Instagram embed after the intro." | The link, and nothing else. Answer: `https://www.instagram.com/p/CxAmPlE123/` | `insert embed below b1` → **b9** | b1 b9 b2 b8 b3 b4 b5 b6 b7 |
| 3 | "Make block 4 a pull quote." | Nothing. | `retype b4` to `quote`, text kept, `style: pull` | unchanged |
| 4 | "Move the list to the end." | Nothing. | `move b6` to `end` | b1 b9 b2 b8 b3 b4 b5 b7 b6 |
| 5 | "Delete the heading." | **Which one: b2 "Getting the beds ready" or b5 "What to plant first"?** | None. A question, no edit. | unchanged |
| 6 | "b5." | Nothing. | `remove b5` | b1 b9 b2 b8 b3 b4 b7 b6 |
| 7 | "Add a warning callout below b3 that says: Don't plant tomatoes before the last frost." | Nothing. | `insert callout below b3`, `tone: warning` → **b10** | b1 b9 b2 b8 b3 b10 b4 b7 b6 |
| 8 | "Move the paragraph up." | **Which one: b1, b3 or b7?** | None. A question, no edit. Answer "never mind" to leave it. | unchanged |
| 9 | "Add a YouTube video at the end and put a divider above it." | The video link. Answer: `https://www.youtube.com/watch?v=dQw4w9WgXcQ` | One batch: `insert video at end` → **b11**, `insert divider above b11` → **b12**. One preview update. | b1 b9 b2 b8 b3 b10 b4 b7 b6 b12 b11 |
| 10 | "Change the b2 heading to 'Beds first' and make it level 3." | Nothing. | `update b2`: `text`, `level: 3` | unchanged |

## What to check

- IDs: `b5` is removed at command 6 and never comes back. The blocks added
  afterwards are `b10`, `b11` and `b12`.
- Command 1: the photo (`../media/photo.jpg` in these fixtures) is copied to
  `media/` beside `content.json` with a low-res copy in
  `media/preview/`, the preview shows it, and nothing is uploaded. The agent
  asks where it should go only when the author says publish.
- Command 2: the agent asks for the link only. No caption, no size.
- Command 9: one preview update for both edits, with both IDs reported.
- The final order is b1 b9 b2 b8 b3 b10 b4 b7 b6 b12 b11.

## Running the expected operations without an agent

`expected-ops.json` holds the operation column in machine form. Applying each
entry's `ops` in turn to a copy of `start.json` with
`scripts/content-model.mjs apply` must give the final order above, a document
that passes `scripts/validate-content.mjs`, and a preview from
`scripts/render-preview.mjs` that shows all eleven IDs.
