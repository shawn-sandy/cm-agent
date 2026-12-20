# Expected detecting-cms report: hugo fixture

Running `detecting-cms` in this folder should produce a report equivalent to
the one below. `cms-publish.json` beside this file is the spec written from it.

## Detected CMS

**CMS:** Hugo
**Confidence:** medium
**Transport:** git-commit

**Evidence**
- `hugo.toml` — present, taxonomies: categories, tags
- `archetypes/posts.md` — TOML front matter: title, date, draft, description,
  tags, categories
- `content/posts/` — 2 .md files, TOML front matter

**Content types**
| Name | Path | Format | Fields (from `archetypes/posts.md` + front matter) |
|------|------|--------|-----------------------------------------------------|
| posts | content/posts | md | title, date, draft, description, tags, categories, lastmod |

**Fields: posts**
| Field | Source | Type | Required | Extra | Used by posts |
|-------|--------|------|----------|-------|---------------|
| title | archetype | string | true | — | 2 of 2 |
| date | archetype | datetime | true | — | 2 of 2 |
| draft | archetype | boolean | false | default: true | 2 of 2 |
| description | archetype | string | false | — | 1 of 2 |
| tags | archetype, taxonomy | array | false | items: string | 2 of 2 |
| categories | archetype, taxonomy | array | false | items: string | 2 of 2 |
| lastmod | front matter only | datetime | false | — | 1 of 2 |

`date` and `lastmod` are `datetime` because the archetype writes `{{ .Date }}`
and the posts carry times.

**Auth**
Not required — content is committed to the repository.

**Unresolved**
- Hugo enforces no front matter. `title` and `date` are marked required by
  convention; confirm with the user.
