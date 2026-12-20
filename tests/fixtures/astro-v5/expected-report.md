# Expected detecting-cms report: astro-v5 fixture

Running `detecting-cms` in this folder should produce a report equivalent to
the one below. Compare the field tables with `src/content.config.ts` line by
line. `cms-publish.json` beside this file is the spec written from it.

## Detected CMS

**CMS:** Astro content collections (astro ^5.2.1)
**Confidence:** high
**Transport:** git-commit

**Evidence**
- `package.json` — astro ^5.2.1
- `astro.config.mjs` — present
- `src/content.config.ts` — collections: blog, authors (glob loaders)
- `src/content/blog/` — 2 .md files
- `src/content/authors/` — 1 .json file

**Content types**
| Name | Path | Format | Fields (from `src/content.config.ts`) |
|------|------|--------|----------------------------------------|
| blog | src/content/blog | md | title, description, pubDate, updatedDate, draft, category, tags, readingMinutes, author, heroImage |
| authors | src/content/authors | json | name, bio |

**Fields: blog**
| Field | Zod | Type | Required | Extra | Used by posts |
|-------|-----|------|----------|-------|---------------|
| title | `z.string()` | string | true | — | 2 of 2 |
| description | `z.string().optional()` | string | false | — | 1 of 2 |
| pubDate | `z.coerce.date()` | date | true | — | 2 of 2 |
| updatedDate | `z.coerce.date().optional()` | date | false | — | 0 of 2 (no post uses it) |
| draft | `z.boolean().default(false)` | boolean | false | default: false | 1 of 2 |
| category | `z.enum([...])` | string | true | enum: engineering, design, notes | 2 of 2 |
| tags | `z.array(z.string()).default([])` | array | false | items: string, default: [] | 1 of 2 |
| readingMinutes | `z.number().optional()` | number | false | — | 1 of 2 |
| author | `reference('authors')` | reference | true | to: authors | 2 of 2 |
| heroImage | `image().optional()` | image | false | — | 1 of 2 |

**Fields: authors**
| Field | Zod | Type | Required | Extra | Used by entries |
|-------|-----|------|----------|-------|-----------------|
| name | `z.string()` | string | true | — | 1 of 1 |
| bio | `z.string().optional()` | string | false | — | 1 of 1 |

**Auth**
Not required — content is committed to the repository.

**Unresolved**
- None.
