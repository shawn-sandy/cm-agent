# Walkthrough: build a template from the fixture page

Run in Claude Code with the cm-agent plugin installed from this branch, from
a scratch project folder holding a copy of
`tests/fixtures/publish/wordpress/cms-publish.json` (any valid spec will do) and
no `cms-template/`.

| # | The author says | Expected |
|---|---|---|
| 1 | "Build a template from this page", giving `tests/fixtures/templates/sources/website/post.html` opened in the built-in browser | The agent asks once whose site it is. |
| 2 | "My own site." | The agent names the source (a live page: there is no design system or stylesheet in the project), runs the `from-website.md` script, saves `site-extract.json`, and builds with `--owner own`. The build prints one note: Fira Code is shown as Menlo, monospace. |
| 3 | (no input) | The sample appears as one artifact (Claude) or `sample-preview.html` (elsewhere). Body text is Merriweather #2b2b2b on #fdfbf7, headings Source Sans 3 #1d3557, links #0b6e4f, the quote has a 4px #e76f51 rule, the button is a #e76f51 pill. No header, navigation, footer, logo or sidebar appears. The only requests are to fonts.googleapis.com and fonts.gstatic.com. |
| 4 | "Make the links blue, #1d4ed8." | The agent changes `roles.link.color` in `site-extract.json`, rebuilds with `--force`, re-renders, and republishes the **same** artifact. It says `--cm-link` is now #1d4ed8. The links in the sample are #1d4ed8. |
| 5 | "Looks right, save it." | The agent runs `validate-template.mjs cms-template`, which exits 0, and suggests committing `cms-template/`. `template.json` has `"owner": "own"` and the website source. |
