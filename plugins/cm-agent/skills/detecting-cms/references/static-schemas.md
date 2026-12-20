# Reading static-site schemas

## Contents

- Why the schema comes first
- Astro: where the schema lives
- Astro: reading a collection
- Zod to spec field types
- Required or optional
- Hugo: archetypes plus front matter
- Reporting confidence
- Sources

Facts checked 2026-12-20 against the Astro and Hugo documentation linked under
Sources.

## Why the schema comes first

Sample frontmatter only shows the fields someone happened to fill in. It misses
optional fields nobody has used yet, and it guesses types from values (a date
written as a string, a one-item list). When a site declares a schema, take the
field list, the types and the required flags from the schema. Read sample files
only to confirm the content directory and the file format.

## Astro: where the schema lives

| Astro version | Config file | How a collection finds its files |
|---------------|-------------|----------------------------------|
| v5 and later | `src/content.config.ts` (or `.js`, `.mjs`) | a `loader`, usually `glob({ pattern, base })` or `file(path)` from `astro/loaders` |
| v4 | `src/content/config.ts` | `type: 'content'` or `type: 'data'`; files sit in `src/content/<collection>/` |

- Astro 5 moved the file out of `src/content/` to `src/content.config.ts`. It
  keeps temporary backwards compatibility for the old location, so a v5 project
  may still have `src/content/config.ts`. Check both paths.
- A v4-style collection (a `type` and no `loader`) still works in v5 as a
  legacy collection. Its files are in `src/content/<collection>/`.
- With a `glob()` loader, the content path is the loader's `base`, not the
  collection name. `glob({ pattern: '**/*.md', base: './src/data/blog' })`
  means `path: "src/data/blog"` and `format: "md"`. A `pattern` that matches
  `{md,mdx}` means the collection takes both; record the format most files use
  and say so in `notes`.
- A `file()` loader reads one JSON or YAML file holding many entries. Record it,
  but tell the user that publishing to it means editing that file, not writing a
  new one.
- `z` is imported from `astro/zod`; `defineCollection` and `reference` come
  from `astro:content`.

## Astro: reading a collection

1. Find each `defineCollection(...)` call and the key it is exported under in
   `export const collections = { ... }`. That key is the collection name.
2. Read the `schema`. It is either `z.object({ ... })` or a function,
   `schema: ({ image }) => z.object({ ... })`, which is how the `image()` helper
   is passed in.
3. Map each key of the object with the table below. Read every chained call: the
   base call sets the type, and `.optional()` or `.default()` sets `required`.
4. Add the Markdown body as a field only if the publishing spec needs it. The
   schema describes frontmatter; the body is not in it.

## Zod to spec field types

The spec types are those `cms-publish.json` allows. Anything not listed here:
report the raw Zod call under **Unresolved** and ask.

| Zod call | Spec `type` | Extra keys |
|----------|-------------|------------|
| `z.string()` | `string` | — |
| `z.string().url()`, `.email()`, `.min()`, `.max(n)` | `string` | `max` from `.max(n)` |
| `z.number()` | `number` | — |
| `z.coerce.number()` | `number` | — |
| `z.boolean()` | `boolean` | — |
| `z.date()` | `date` | — |
| `z.coerce.date()` | `date` | — |
| `z.enum(['a', 'b'])` | `string` | `enum: ["a", "b"]` |
| `z.array(z.string())` | `array` | `items: "string"` |
| `z.array(z.enum([...]))` | `array` | `items: "string"`, `enum` |
| `z.array(reference('c'))` | `array` | `items: "reference"`, `to: "c"` |
| `reference('c')` | `reference` | `to: "c"` |
| `image()` | `image` | — |
| `z.object({ ... })` as the schema | — | the content type; each key is a field |
| `z.object({ ... })` nested in a key | — | not a single field: report it under **Unresolved** |
| `.optional()` | — | `required: false` |
| `.default(v)` | — | `required: false`, `default: v` |
| `.describe('text')` | — | `description: "text"` |

`z.enum` has no spec type of its own. It is a `string` whose allowed values go
in the `enum` key.

`z.coerce.date()` maps to `date`, not `datetime`: Astro gives a `Date` either
way, and posts usually carry a calendar day. Use `datetime` only when the
existing files hold times as well.

## Required or optional

- A field with `.optional()` or `.default(...)` anywhere in its chain is
  `required: false`. A `.default(v)` also records `default: v` in the spec.
- Every other field in the schema is `required: true`, even when no existing
  post uses it. The schema wins over the samples.
- A field that appears in frontmatter but not in the schema never reaches the
  site: a plain `z.object` drops unknown keys. Report it under **Unresolved**;
  do not add it to the spec.
- Report fields no sample uses, marked as such. Those are exactly the fields
  frontmatter inference misses.

## Hugo: archetypes plus front matter

Hugo has no schema. The nearest thing is the archetype, the template
`hugo new content` copies into a new file.

- Archetypes live in `archetypes/` at the project root. For
  `hugo new content posts/x.md`, Hugo looks in this order:
  `archetypes/posts.md`, `themes/<theme>/archetypes/posts.md`,
  `archetypes/default.md`, `themes/<theme>/archetypes/default.md`, then its
  built-in default (`date`, `draft`, `title`).
- Front matter is TOML (`+++`), YAML (`---`) or JSON. The project config is
  `hugo.toml` (or `.yaml`, `.json`); older projects use `config.toml`.
- Take the field list from the section's archetype, then add any field that
  existing files in `content/<section>/` use and the archetype lacks.
- Types come from Hugo's predefined fields where one matches: `title`,
  `description`, `summary`, `slug` are `string`; `draft` is `boolean`;
  `date`, `lastmod`, `publishDate`, `expiryDate` are `date` (or `datetime` when
  the values carry a time, as `{{ .Date }}` does); `aliases`, `keywords` are
  `array` of `string`; `weight` is `number`.
- Taxonomy keys (`tags`, `categories`, or the keys under `taxonomies` in the
  project config) are `array` with `items: "string"`.
- Hugo enforces nothing, so required is a judgement: mark `title` and `date`
  `required: true` and every other field `required: false`. Carry archetype
  values such as `draft = true` over as `default`.
- Custom fields belong under `params` in current Hugo. Report a custom
  top-level key under **Unresolved**.

## Reporting confidence

| Source of the field list | Confidence |
|--------------------------|------------|
| Astro schema read in full | high |
| Astro schema with a call this table does not cover | medium, with the call under **Unresolved** |
| Hugo archetype plus existing front matter | medium |
| Sample frontmatter only, no schema or archetype | low |

Name the source in the report's field table header, for example
"Fields (from `src/content.config.ts`)" or
"Fields (from `archetypes/posts.md` + front matter)".

## Sources

- Astro content collections:
  <https://docs.astro.build/en/guides/content-collections/>
- Astro `astro:content` reference (`image()`, `reference()`, `loader`):
  <https://docs.astro.build/en/reference/modules/astro-content/>
- Astro v5 upgrade guide (config file move, legacy collections):
  <https://docs.astro.build/en/guides/upgrade-to/v5/>
- Hugo archetypes: <https://gohugo.io/content-management/archetypes/>
- Hugo front matter: <https://gohugo.io/content-management/front-matter/>
