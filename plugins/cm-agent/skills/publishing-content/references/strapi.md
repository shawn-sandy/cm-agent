# Strapi connector

Publishing a draft to Strapi through its REST API with an API token. Covers
Strapi 5 (the current major, checked against 5.67.0) and Strapi 4, whose
response shape and draft handling differ.

Facts checked 2026-12-20 against these official pages:

- REST API reference (v5): https://docs.strapi.io/cms/api/rest
- REST API `status` (v5): https://docs.strapi.io/cms/api/rest/status
- REST API filters (v5): https://docs.strapi.io/cms/api/rest/filters
- REST API upload (v5): https://docs.strapi.io/cms/api/rest/upload
- API tokens (v5): https://docs.strapi.io/cms/features/api-tokens
- Models and `schema.json` (v5): https://docs.strapi.io/cms/backend-customization/models
- Content-type Builder (v5): https://docs.strapi.io/cms/features/content-type-builder
- New response format, v4 to v5:
  https://docs.strapi.io/cms/migration/v4-to-v5/breaking-changes/new-response-format
- `publicationState` removed, v4 to v5:
  https://docs.strapi.io/dev-docs/migration/v4-to-v5/breaking-changes/publication-state-removed
- REST API reference (v4): https://docs-v4.strapi.io/dev-docs/api/rest
- Filters, locale, publication state (v4):
  https://docs-v4.strapi.io/dev-docs/api/rest/filters-locale-publication
- Upload plugin (v4): https://docs-v4.strapi.io/dev-docs/plugins/upload

Two facts are not on any docs page read, and came from Strapi's own source:
the v4 create default (`core-api/service/collection-type.ts` at tag
`v4.25.0` in `github.com/strapi/strapi`) and the blocks node shapes (the
`blocks-validator.js` shipped in `@strapi/core` 5.67.0, plus the official
`github.com/strapi/blocks-react-renderer` README). They are marked where used.

## Contents

- Auth
- Content model discovery
- Field mapping
- Body format
- Media
- Create or update
- Read back
- Going live
- Dry run example
- Failure modes

## Auth

| Env var | Holds |
|---------|-------|
| `STRAPI_URL` | The server origin, e.g. `http://localhost:1337`. No trailing slash. |
| `STRAPI_API_TOKEN` | An API token with create, update and find on the content type, plus upload. |

Create the token in the admin panel: **Settings > Global settings > API
Tokens > Create new API Token**. Give it a name, a duration (7, 30 or 90 days,
or Unlimited) and a type. Use **Custom** and enable only `find`, `findOne`,
`create` and `update` on the target type and `upload` on Upload; a Read-only
token can only `find` and `findOne`. Unless the server sets
`admin.secrets.encryptionKey`, the token is shown once, right after creation
or regeneration, so the user must copy it into the environment then.

Send it on every request:

```
Authorization: Bearer ****
Content-Type: application/json
```

In the spec this is `"auth": { "type": "token", "envVars": ["STRAPI_URL",
"STRAPI_API_TOKEN"] }`, and `transport.baseUrl` is `{STRAPI_URL}/api`. The
`/api` prefix is the default and can be changed by the server's `rest.prefix`.

## Content model discovery

Read the schema, not sample entries. In order:

1. **Local code.** Each collection type is
   `src/api/<api-name>/content-types/<content-type-name>/schema.json`. Take
   `info.pluralName` as the spec's `resource` (it is the REST path segment),
   `options.draftAndPublish` for Draft and Publish (it defaults to `true`), and
   `attributes` for the fields.
2. **No local code.** `GET {STRAPI_URL}/api/content-type-builder/content-types`
   lists every type with the same `schema` object; append `/api::post.post`
   for one. This route is not on the docs pages read; it was confirmed on a
   local Strapi 5.67.0 with a Full access token. A Custom token needs the
   Content-type Builder permission.
3. Neither works: ask the user for the field list. Do not guess from entries.

Tell the versions apart before writing anything. Strapi 5 entries carry a
string `documentId`; Strapi 4 entries carry only a numeric `id` and wrap
fields in `attributes`. `package.json` `@strapi/strapi` gives the exact
version when the code is local. Record the major as `cmsVersion`.

## Field mapping

| Strapi attribute `type` | Spec field type | Notes |
|-------------------------|-----------------|-------|
| `string`, `email`, `uid` | `string` | A `uid` with `targetField` is the slug; send it explicitly. |
| `text` | `text` | Plain, multi-line. |
| `richtext` | `richtext` | Markdown string. The only rich text type in v4. |
| `blocks` | `richtext` | v5 blocks JSON array. Say `"description": "blocks"` in the spec. |
| `enumeration` | `string` | Copy `enum` into the spec field's `enum`. |
| `integer`, `biginteger`, `float`, `decimal` | `number` | |
| `boolean` | `boolean` | |
| `date` | `date` | `YYYY-MM-DD`. |
| `datetime`, `timestamp` | `datetime` | ISO 8601. |
| `media` (single) | `image` or `file` | Set by uploaded file `id`. See Media. |
| `media` (`"multiple": true`) | `array` | `"items": "number"`, file ids. |
| `relation` | `reference` | `"to"` is the target type. Send ids. |
| `json`, `component`, `dynamiczone`, `customField` | — | Leave out of the spec and say so; there is no safe generic mapping. |

`required` in the spec copies `required` from the attribute. Never put `id`,
`documentId`, `createdAt`, `updatedAt` or `publishedAt` in the spec's fields;
Strapi sets them. Strapi 5 also rejects an attribute named `status` when Draft
and Publish is on.

## Body format

Check the body attribute's type in the schema; the version alone does not
decide it.

**`richtext` (v4, and v5 "Rich Text (Markdown)").** A Markdown string. Send the
draft's body as is, minus the frontmatter. Local image paths still need
uploading and rewriting to the uploaded file's `url` (see Media).

**`blocks` (v5 "Rich Text (Blocks)").** A JSON array of block nodes. Convert
the Markdown node by node; the shapes below are what Strapi 5.67.0 validates:

| Markdown | Block node |
|----------|------------|
| Paragraph | `{ "type": "paragraph", "children": [inline…] }` |
| `##` heading | `{ "type": "heading", "level": 2, "children": [inline…] }` (levels 1–6) |
| `-` list / `1.` list | `{ "type": "list", "format": "unordered" \| "ordered", "children": [list-item…] }` |
| List item | `{ "type": "list-item", "children": [inline…] }`; a nested list goes beside it in the parent list's `children` |
| `>` quote | `{ "type": "quote", "children": [inline…] }` |
| Fenced code | `{ "type": "code", "language": "javascript", "children": [{ "type": "text", "text": "…" }] }` |
| Image | `{ "type": "image", "image": <file object from the upload response>, "children": [{ "type": "text", "text": "" }] }` |

Inline nodes are text or link only:

- Text: `{ "type": "text", "text": "…" }` with optional `bold`, `italic`,
  `underline`, `strikethrough` and `code` set to `true`.
- Link: `{ "type": "link", "url": "…", "children": [text…] }`.

Paragraphs, headings and quotes need at least one inline child. There is no
table, horizontal rule or HTML node: show any such Markdown at dry run and ask
how to render it rather than dropping it.

## Media

Upload first, then link by id. `POST {STRAPI_URL}/api/upload` takes
`multipart/form-data` (do not set `Content-Type` by hand; `fetch` sets the
boundary):

```js
const form = new FormData();
form.append('files', new Blob([bytes], { type: 'image/png' }), 'connector-cover.png');
form.append('fileInfo', JSON.stringify({ alternativeText: 'Four labelled boxes connected to one Markdown file' }));
const res = await fetch(`${process.env.STRAPI_URL}/api/upload`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.STRAPI_API_TOKEN}` },
  body: form,
});
const [file] = await res.json(); // an array, in the order sent
```

The response is an array of file objects (`id`, `documentId`, `name`, `url`,
`mime`, `hash`, …). Use them two ways:

- **Media field** (`cover`, `featuredImage`): send the file's numeric `id` in
  the entry body, `"cover": 12`. Confirmed on Strapi 5.67.0.
- **In the body**: for `blocks`, put the whole file object in an `image`
  node; for `richtext`, rewrite the Markdown image to the file's `url`.

Both versions also accept `ref`, `refId` and `field` in the upload form to
attach a file to an existing entry. Every upload is a write to the media
library: list the files in the dry run, and upload only after the yes.

## Create or update

Always find first, by slug, so a second run updates instead of duplicating.
Strapi 5 accepted a second draft with the same `uid` slug on 5.67.0, so the
find is the only guard.

**Strapi 5** — look in drafts, since that is where this skill writes:

```
GET {STRAPI_URL}/api/posts?status=draft&filters[slug][$eq]=shipping-a-cms-connector&fields[0]=documentId&fields[1]=publishedAt
```

- `data` is empty: create.
  `POST {STRAPI_URL}/api/posts?status=draft` with `{ "data": { … } }`.
- One match: update by its `documentId`.
  `PUT {STRAPI_URL}/api/posts/{documentId}?status=draft` with
  `{ "data": { … } }`. `PUT` is partial; fields left out keep their values.
- More than one match: stop and show them. Do not pick one.

**Strapi 4** — the same idea with `publicationState` and numeric ids:

```
GET {STRAPI_URL}/api/posts?publicationState=preview&filters[slug][$eq]=shipping-a-cms-connector
```

Then `POST {STRAPI_URL}/api/posts` or `PUT {STRAPI_URL}/api/posts/{id}`, with
the body below.

An update overwrites content someone may have edited in the admin panel. Show
the current values beside the new ones and get its own yes before the `PUT`,
separate from the yes for a create.

**Keep it a draft.** This is the one place where a wrong default goes live:

- **v5:** the REST API defaults `status` to `published` on `POST` and `PUT`.
  A request without `?status=draft` publishes immediately. Always send it.
- **v4:** the docs pages read do not state the default. Strapi's v4 core
  service sets `publishedAt` to the current time unless the body has a
  `publishedAt` key (source code, see the top). Always send
  `"publishedAt": null` in the `data` of a v4 create.

Response shapes for the same entry:

```json
// Strapi 5: flat, string documentId
{ "data": { "id": 1, "documentId": "a1b2c3d4e5f6g7h8i9j0k1l2", "title": "…", "slug": "…", "publishedAt": null }, "meta": {} }

// Strapi 4: numeric id, fields in attributes
{ "data": { "id": 1, "attributes": { "title": "…", "slug": "…", "publishedAt": null } }, "meta": {} }
```

Strapi 5 returns the v4 shape when the request sends
`Strapi-Response-Format: v4`, but `documentId` stays the identifier for v5
routes. Read the shape you get; do not assume one from the version alone.

## Read back

Read the entry by the identifier the write returned, as a draft:

- v5: `GET {STRAPI_URL}/api/posts/{documentId}?status=draft&populate=cover`
- v4: `GET {STRAPI_URL}/api/posts/{id}?publicationState=preview&populate=cover`

Compare each sent field with the response (v5 `data.<field>`, v4
`data.attributes.<field>`). Media and relations come back only with
`populate`. Then check the draft really is a draft: `publishedAt` must be
`null`. On v5, `GET {STRAPI_URL}/api/posts/{documentId}` without `status`
returns 404 for a never-published entry, which is a second proof. Report the
`documentId` (v5) or `id` (v4).

## Going live

Only after the draft is read back, and only on a separate, explicit yes that
names the entry and says it will be publicly visible:

- v5: `PUT {STRAPI_URL}/api/posts/{documentId}` with `{ "data": {} }` and no
  `status` publishes the draft unchanged. A body without `data` returns 400.
- v4: `PUT {STRAPI_URL}/api/posts/{id}` with
  `{ "data": { "publishedAt": "<now, ISO 8601>" } }`.

Read back without `status` (v5) or with `publicationState=live` (v4) and
check `publishedAt` is set. On v5, any later `PUT` without `?status=draft`
publishes again; keep sending it on every update.

## Dry run example

For `tests/fixtures/publish/draft.md` against the fixture spec
(`tests/fixtures/publish/strapi/cms-publish.json`), Strapi 5, `content` a
`blocks` field, `STRAPI_URL=http://localhost:1337`. Show all of this, send
none of it.

1. Find:

   ```
   GET http://localhost:1337/api/posts?status=draft&filters[slug][$eq]=shipping-a-cms-connector&fields[0]=documentId&fields[1]=publishedAt
   Authorization: Bearer ****
   ```

2. Uploads, after the yes: `./images/connector-cover.png` (alt "Four labelled
   boxes connected to one Markdown file") for `cover`, and
   `./images/connector-diagram.png` for the body image. Both
   `POST http://localhost:1337/api/upload`, `Authorization: Bearer ****`.

3. Create, if the find returned nothing:

   ```
   POST http://localhost:1337/api/posts?status=draft
   Authorization: Bearer ****
   Content-Type: application/json
   ```

   ```json
   {
     "data": {
       "title": "Shipping a CMS connector: notes from the first build",
       "slug": "shipping-a-cms-connector",
       "excerpt": "What it takes to publish one Markdown draft to four different CMSes.",
       "cover": "<id of the uploaded connector-cover.png>",
       "categories": ["<id of category Engineering>"],
       "tags": ["<id of tag cms>", "<id of tag publishing>", "<id of tag agents>"],
       "content": [
         { "type": "heading", "level": 2, "children": [{ "type": "text", "text": "Why one draft" }] },
         { "type": "paragraph", "children": [{ "type": "text", "text": "Every CMS stores a post differently, but the writing starts in the same place: a Markdown file with frontmatter. This draft is the shared test input for every connector guide." }] },
         { "type": "heading", "level": 2, "children": [{ "type": "text", "text": "What changes per CMS" }] },
         { "type": "list", "format": "unordered", "children": [
           { "type": "list-item", "children": [{ "type": "text", "text": "The " }, { "type": "text", "text": "body format", "bold": true }, { "type": "text", "text": ": HTML, Markdown, blocks JSON or rich-text JSON" }] },
           { "type": "list-item", "children": [{ "type": "text", "text": "How " }, { "type": "text", "text": "categories and tags", "bold": true }, { "type": "text", "text": " are referenced: by name, ID or UUID" }] },
           { "type": "list-item", "children": [{ "type": "text", "text": "How " }, { "type": "text", "text": "media", "bold": true }, { "type": "text", "text": " is uploaded and linked" }] },
           { "type": "list-item", "children": [{ "type": "text", "text": "What " }, { "type": "text", "text": "draft", "bold": true }, { "type": "text", "text": " and " }, { "type": "text", "text": "published", "bold": true }, { "type": "text", "text": " mean" }] }
         ] },
         { "type": "paragraph", "children": [
           { "type": "text", "text": "Read the " },
           { "type": "link", "url": "https://example.com/docs/spec-format", "children": [{ "type": "text", "text": "publishing spec format" }] },
           { "type": "text", "text": " for the field types every connector maps to." }
         ] },
         { "type": "image", "image": "<file object returned by the connector-diagram.png upload, alternativeText \"A diagram of one draft going to four CMSes\">", "children": [{ "type": "text", "text": "" }] },
         { "type": "heading", "level": 2, "children": [{ "type": "text", "text": "A small example" }] },
         { "type": "code", "language": "javascript", "children": [{ "type": "text", "text": "const status = 'draft';\nconsole.log(`Publishing as ${status}`);" }] },
         { "type": "paragraph", "children": [{ "type": "text", "text": "The post stays a draft until someone confirms that it should go live." }] }
       ]
     }
   }
   ```

   The `<…>` placeholders are filled from the upload responses and from
   `GET /api/categories?filters[name][$eq]=Engineering` (and the same for
   each tag) before the request is sent; a name with no match is reported,
   not created. Frontmatter keys `featuredImage` and `featuredImageAlt` map to
   `cover` and its `alternativeText`; no frontmatter key is dropped.

4. On a second run the find returns one `documentId`, and step 3 becomes
   `PUT http://localhost:1337/api/posts/{documentId}?status=draft` with the
   same body, after its own confirmation.

On Strapi 4 with a `richtext` `content`, the same request is
`POST http://localhost:1337/api/posts` with `"publishedAt": null` in `data`
and `content` as the Markdown body string, its image rewritten to the
uploaded file's `url`.

## Failure modes

| Status | Usual cause |
|--------|-------------|
| 401 | `STRAPI_API_TOKEN` unset, mistyped, expired, or invalidated by a changed `API_TOKEN_SALT`. |
| 403 | No `Authorization` header, or a Read-only or Custom token without `create`, `update` or `upload` on this type. |
| 404 on the collection | Wrong `resource` (use `info.pluralName`), or `baseUrl` missing `/api`. |
| 404 on one entry | v5: reading a never-published entry without `?status=draft`, or a numeric `id` where `documentId` belongs. |
| 400 `ValidationError` "Invalid key …" | A field not in the content type. Re-run writing-publish-specs; do not edit the payload by hand. |
| 400 on a `blocks` field | A node shape Strapi rejects, e.g. a paragraph with no children or an inline type other than text or link. |
| 400 on `PUT` with no `data` | Publishing needs `{ "data": {} }`, not an empty body. |
| 400 with `status` in `populate` | `status` must be a root query parameter. |
| Entry is live after a create | v5 request sent without `?status=draft`, or v4 create without `"publishedAt": null`. Tell the user at once; unpublishing is their call. |
| Empty `data` on a find that should match | v5 searched published only (no `status=draft`), v4 without `publicationState=preview`, or a case mismatch: `$eq` is case-sensitive, `$eqi` is not. |
