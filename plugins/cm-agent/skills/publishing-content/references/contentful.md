# Contentful connector

Publishes a draft to Contentful through the Content Management API (CMA) over
plain HTTP, using the `rest` transport. It does not use the
`contentful-management` package, so nothing has to be installed in the user's
project.

- **API version:** CMA v1, selected by the header
  `Content-Type: application/vnd.contentful.management.v1+json`.
- **Facts checked 2026-12-20** against the official documentation:
  - [CMA overview](https://www.contentful.com/developers/docs/references/content-management-api/)
  - [Entries](https://www.contentful.com/developers/docs/references/content-management-api/entries/create-an-entry),
    [update an entry](https://www.contentful.com/developers/docs/references/content-management-api/entries/create-an-entry-with-a-specified-id),
    [publish an entry](https://www.contentful.com/developers/docs/references/content-management-api/entries/publish-an-entry),
    [unpublish an entry](https://www.contentful.com/developers/docs/references/content-management-api/entries/unpublish-an-entry)
  - [Content types](https://www.contentful.com/developers/docs/references/content-management-api/content-types/get-all-content-types-of-a-space),
    [locales](https://www.contentful.com/developers/docs/references/content-management-api/locales/get-all-locales-of-a-space)
  - [Assets](https://www.contentful.com/developers/docs/references/content-management-api/assets),
    [uploads](https://www.contentful.com/developers/docs/references/content-management-api/uploads)
  - [Search parameters](https://www.contentful.com/developers/docs/references/content-delivery-api/search-parameters)
  - [Authentication](https://www.contentful.com/developers/docs/references/authentication/),
    [errors](https://www.contentful.com/developers/docs/references/errors/)
  - [Data model](https://www.contentful.com/developers/docs/concepts/data-model/),
    [Rich Text](https://www.contentful.com/developers/docs/concepts/rich-text/)
    and the node list in the official
    [`rich-text-types` source](https://github.com/contentful/rich-text/tree/master/packages/rich-text-types/src)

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

Three environment variables, named in `auth.envVars`:

| Variable | Holds |
| --- | --- |
| `CONTENTFUL_SPACE_ID` | The space ID |
| `CONTENTFUL_ENVIRONMENT` | The environment ID, e.g. `master` or a test environment |
| `CONTENTFUL_MANAGEMENT_TOKEN` | A CMA personal access token |

Create the token in the Contentful web app: open the space, then
**Settings → CMA tokens → Create personal access token**, name it, and
**Generate**. Copy it at once; it cannot be shown again. Use a space set aside
for testing until the flow is proven.

Send it on every request as a header:

```
Authorization: Bearer ****
```

Contentful also accepts an `access_token` query parameter. Never use it: the
skill's credential rule forbids a token in a URL.

Every JSON request also sends
`Content-Type: application/vnd.contentful.management.v1+json`. Without it,
Contentful routes the request to the latest API version, which may not be v1.
Uploads are the one exception: they send `application/octet-stream`.

All paths below hang off
`https://api.contentful.com/spaces/{CONTENTFUL_SPACE_ID}/environments/{CONTENTFUL_ENVIRONMENT}`,
written `{base}`. EU data residency spaces use `api.eu.contentful.com` instead.
Fill the braces from the environment at request time; never write the values
into `cms-publish.json`.

## Content model discovery

Content types come from the API, not from files in the project:

```
GET {base}/content_types
Authorization: Bearer ****
```

The response is a collection: `items`, `total`, `skip`, `limit`. Each item has
a `sys.id` (the ID sent as `X-Contentful-Content-Type`), a `name`, a
`displayField` and a `fields` array. Each field carries `id`, `name`, `type`,
`required`, `localized`, `validations`, and for links `linkType`, for arrays
`items`.

Locales come from:

```
GET {base}/locales
Authorization: Bearer ****
```

The locale with `default: true` is the one every field value is keyed by. Write
it into `transport.locale` in the spec.

Pick the content type with the user. When several could hold a blog post, ask.
Record its ID as `contentTypeId` on the spec's content type, and set
`resource` to `entries`.

## Field mapping

| Contentful type | Spec type | Notes |
| --- | --- | --- |
| `Symbol` (Short text) | `string` | Max 256 characters. Use for the slug. |
| `Text` (Long text) | `text`, or `richtext` when it holds the Markdown body | Max 50,000 characters. Equality search does not work on it. |
| `RichText` | `richtext` | A Rich Text document, see Body format. |
| `Integer`, `Number` | `number` | |
| `Boolean` | `boolean` | |
| `Date` | `date` or `datetime` | ISO 8601; the time part is optional. |
| `Link`, `linkType: Asset` | `image` or `file` | Value is a link to an asset, see Media. |
| `Link`, `linkType: Entry` | `reference` | Add `"to"` with the target content type. |
| `Array` of `Symbol` | `array`, `"items": "string"` | Categories and tags as plain strings. |
| `Array` of `Link` | `array`, `"items": "reference"` | Entries or assets, never both. |
| `Location`, `Object` | none | No spec type. Leave it out and say so in `notes`. |

**Fields are sent per locale.** Every value is wrapped in an object keyed by
locale code:

```json
{ "fields": { "title": { "en-US": "Shipping a CMS connector" } } }
```

Send each field under the default locale. Add other locales only for fields
whose `localized` flag is true, and only when the draft supplies them.

Draft frontmatter `tags` go to the content type's own tags field when it has
one. They are not Contentful's environment-level `metadata.tags`; do not write
those unless the user asks.

## Body format

The target depends on the body field's type.

**`RichText`:** convert the Markdown into one Rich Text document. The rules
from the official docs and the `rich-text-types` source:

- Exactly one root: `{ "nodeType": "document", "data": {}, "content": [...] }`.
- Only block nodes sit directly under the document: `paragraph`,
  `heading-1` to `heading-6`, `unordered-list`, `ordered-list`, `hr`,
  `blockquote`, `embedded-entry-block`, `embedded-asset-block`,
  `embedded-resource-block`, `table`.
- Text lives only in paragraphs and headings. A list holds `list-item` nodes,
  and a `list-item` holds blocks, usually a `paragraph`. A `blockquote` holds
  paragraphs only.
- A text node is `{ "nodeType": "text", "value": "...", "marks": [], "data": {} }`.
  Marks are objects: `{ "type": "bold" }`; the types are `bold`, `italic`,
  `underline`, `code`, `superscript`, `subscript`. Group neighbouring text with
  the same marks into one node.
- A link is an inline `hyperlink` node with `data.uri` and text content.
- An image is an `embedded-asset-block` whose
  `data.target` is `{ "sys": { "id": "<asset id>", "type": "Link", "linkType": "Asset" } }`.
  The asset must exist first, see Media.
- No custom node types or marks are allowed.

Markdown to Rich Text:

| Markdown | Rich Text |
| --- | --- |
| Paragraph (soft line breaks joined with spaces) | `paragraph` |
| `##` heading | `heading-2` (and so on for each level) |
| `-` list | `unordered-list` → `list-item` → `paragraph` |
| `1.` list | `ordered-list` → `list-item` → `paragraph` |
| `**bold**`, `*italic*`, `` `code` `` | text node with that mark |
| `[text](url)` | `hyperlink` with `data.uri` |
| `![alt](path)` on its own line | `embedded-asset-block` |
| `>` quote | `blockquote` → `paragraph` |
| `---` | `hr` |
| Fenced code block | No code block node exists. Use one `paragraph` whose single text node carries the `code` mark, with the lines joined by `\n`. Say at dry run that the fence and language are lost. |

A content type's `validations` on the field can narrow which nodes it accepts.
Read them from the content type; if `embedded-asset-block` or `hyperlink` is
not allowed, say so at dry run instead of sending a body that will be refused.

**`Text` (Long text) used for Markdown:** send the Markdown as a string. Replace
each local image path with the processed asset's `fields.file.<locale>.url`,
see Media. Keep the body under 50,000 characters.

Show the converted body in full at dry run either way.

## Media

An image takes three requests, then a fourth at go-live time. The draft has two:
`featuredImage` and the inline diagram.

1. **Upload the bytes** to the upload host (`upload.contentful.com`, or
   `upload.eu.contentful.com` for EU spaces):

   ```
   POST https://upload.contentful.com/spaces/{CONTENTFUL_SPACE_ID}/environments/{CONTENTFUL_ENVIRONMENT}/uploads
   Authorization: Bearer ****
   Content-Type: application/octet-stream

   <file bytes>
   ```

   The response's `sys.id` is the upload ID. An upload not attached to an asset
   and processed within 24 hours is deleted. The per-endpoint reference page
   prints `api.contentful.com` as the host here; the Uploads section names the
   upload host, which is the one to use.

2. **Create the asset**, linking the upload:

   ```
   POST {base}/assets
   Authorization: Bearer ****
   Content-Type: application/vnd.contentful.management.v1+json

   { "fields": {
       "title": { "en-US": "<alt text>" },
       "file": { "en-US": {
         "contentType": "image/png",
         "fileName": "connector-cover.png",
         "uploadFrom": { "sys": { "type": "Link", "linkType": "Upload", "id": "<upload id>" } }
       } } } }
   ```

   Keep the asset's `sys.id` and `sys.version`. Use the Markdown alt text or
   `featuredImageAlt` as the title.

3. **Process it**, once per locale:

   ```
   PUT {base}/assets/{assetId}/files/en-US/process
   Authorization: Bearer ****
   X-Contentful-Version: <asset version>
   ```

   This returns 204 before processing may have finished. Read the asset back
   (`GET {base}/assets/{assetId}`) until `fields.file.en-US.url` is present;
   that is the sign processing succeeded.

4. **Publish the asset** only in Going live.

Link it from the entry by ID:

```json
"featuredImage": { "en-US": { "sys": { "type": "Link", "linkType": "Asset", "id": "<asset id>" } } }
```

On a second run, reuse the asset IDs the entry already links when the file name
is unchanged, instead of uploading a duplicate. Ask before replacing an image.

## Create or update

Look up the slug first. Equality search on a field needs `content_type`, and it
works on `Symbol` fields, not `Text`:

```
GET {base}/entries?content_type=blogPost&fields.slug=shipping-a-cms-connector&limit=1
Authorization: Bearer ****
```

- **`total` is 0:** create. New entries are always drafts.

  ```
  POST {base}/entries
  Authorization: Bearer ****
  Content-Type: application/vnd.contentful.management.v1+json
  X-Contentful-Content-Type: blogPost
  ```

- **`total` is 1:** this is an update. Say so, show what changes, and get its
  own yes before sending. Contentful uses optimistic locking: send the full
  entry and the version you read.

  ```
  PUT {base}/entries/{entryId}
  Authorization: Bearer ****
  Content-Type: application/vnd.contentful.management.v1+json
  X-Contentful-Version: <items[0].sys.version>
  ```

  The PUT body replaces the entry's fields. Start from `items[0].fields`, change
  only the fields the spec maps, and send the merged object, so fields outside
  the spec are not wiped.

- **`total` above 1:** stop and ask which entry is meant.

In plain JavaScript (Node 18+), with the token from the environment:

```js
const base = `https://api.contentful.com/spaces/${process.env.CONTENTFUL_SPACE_ID}` +
  `/environments/${process.env.CONTENTFUL_ENVIRONMENT}`;
const headers = {
  Authorization: `Bearer ${process.env.CONTENTFUL_MANAGEMENT_TOKEN}`,
  'Content-Type': 'application/vnd.contentful.management.v1+json',
};
const q = new URLSearchParams({
  content_type: 'blogPost', 'fields.slug': slug, limit: '1',
});
const found = await (await fetch(`${base}/entries?${q}`, { headers })).json();
const existing = found.items[0];
const res = existing
  ? await fetch(`${base}/entries/${existing.sys.id}`, {
      method: 'PUT',
      headers: { ...headers, 'X-Contentful-Version': String(existing.sys.version) },
      body: JSON.stringify({ fields: { ...existing.fields, ...fields } }),
    })
  : await fetch(`${base}/entries`, {
      method: 'POST',
      headers: { ...headers, 'X-Contentful-Content-Type': 'blogPost' },
      body: JSON.stringify({ fields }),
    });
```

Keep `sys.id` and `sys.version` from the response for read-back and going live.
Stay under the default rate limit of 7 requests per second.

## Read back

```
GET {base}/entries/{entryId}
Authorization: Bearer ****
```

Compare `fields` with the dry-run body, locale by locale. Check
`sys.version` moved forward, and that `sys.publishedVersion` is absent for a
new entry: it is still a draft. A second run must find the same `sys.id`,
ending with one entry, not two.

## Going live

Creating and updating never publish. Publishing is its own request, offered
only after read-back matches, and confirmed separately: say plainly that the
entry will be publicly visible through the Content Delivery API.

Publish each linked asset first, then the entry, each with its current version:

```
PUT {base}/assets/{assetId}/published
Authorization: Bearer ****
X-Contentful-Version: <asset sys.version>
```

```
PUT {base}/entries/{entryId}/published
Authorization: Bearer ****
X-Contentful-Version: <entry sys.version>
```

The response's `sys.publishedVersion` confirms it. To take it down again:
`DELETE {base}/entries/{entryId}/published` with the same version header.

## Dry run example

For `tests/fixtures/publish/draft.md` against the fixture spec, first run, no
entry found. The lookups (`content_types`, `locales`, the slug query) are reads
and may run during the dry run. Nothing below is sent until the user says yes.
`{base}` is
`https://api.contentful.com/spaces/{CONTENTFUL_SPACE_ID}/environments/{CONTENTFUL_ENVIRONMENT}`.

**Requests 1 to 3, featured image** (`./images/connector-cover.png`):

```
POST https://upload.contentful.com/spaces/{CONTENTFUL_SPACE_ID}/environments/{CONTENTFUL_ENVIRONMENT}/uploads
Authorization: Bearer ****
Content-Type: application/octet-stream

<bytes of ./images/connector-cover.png>
```

```
POST {base}/assets
Authorization: Bearer ****
Content-Type: application/vnd.contentful.management.v1+json

{
  "fields": {
    "title": { "en-US": "Four labelled boxes connected to one Markdown file" },
    "file": {
      "en-US": {
        "contentType": "image/png",
        "fileName": "connector-cover.png",
        "uploadFrom": { "sys": { "type": "Link", "linkType": "Upload", "id": "{coverUploadId}" } }
      }
    }
  }
}
```

```
PUT {base}/assets/{coverAssetId}/files/en-US/process
Authorization: Bearer ****
X-Contentful-Version: 1
```

**Requests 4 to 6, inline image** (`./images/connector-diagram.png`): the same
three, with `fileName` `connector-diagram.png`, title
`A diagram of one draft going to four CMSes`, and IDs `{diagramUploadId}` and
`{diagramAssetId}`.

**Request 7, the entry:**

```
POST {base}/entries
Authorization: Bearer ****
Content-Type: application/vnd.contentful.management.v1+json
X-Contentful-Content-Type: blogPost
```

```json
{
  "fields": {
    "title": { "en-US": "Shipping a CMS connector: notes from the first build" },
    "slug": { "en-US": "shipping-a-cms-connector" },
    "excerpt": { "en-US": "What it takes to publish one Markdown draft to four different CMSes." },
    "categories": { "en-US": ["Engineering"] },
    "tags": { "en-US": ["cms", "publishing", "agents"] },
    "featuredImage": {
      "en-US": { "sys": { "type": "Link", "linkType": "Asset", "id": "{coverAssetId}" } }
    },
    "body": {
      "en-US": {
        "nodeType": "document",
        "data": {},
        "content": [
          { "nodeType": "heading-2", "data": {}, "content": [
            { "nodeType": "text", "value": "Why one draft", "marks": [], "data": {} }
          ] },
          { "nodeType": "paragraph", "data": {}, "content": [
            { "nodeType": "text", "value": "Every CMS stores a post differently, but the writing starts in the same place: a Markdown file with frontmatter. This draft is the shared test input for every connector guide.", "marks": [], "data": {} }
          ] },
          { "nodeType": "heading-2", "data": {}, "content": [
            { "nodeType": "text", "value": "What changes per CMS", "marks": [], "data": {} }
          ] },
          { "nodeType": "unordered-list", "data": {}, "content": [
            { "nodeType": "list-item", "data": {}, "content": [
              { "nodeType": "paragraph", "data": {}, "content": [
                { "nodeType": "text", "value": "The ", "marks": [], "data": {} },
                { "nodeType": "text", "value": "body format", "marks": [{ "type": "bold" }], "data": {} },
                { "nodeType": "text", "value": ": HTML, Markdown, blocks JSON or rich-text JSON", "marks": [], "data": {} }
              ] }
            ] },
            { "nodeType": "list-item", "data": {}, "content": [
              { "nodeType": "paragraph", "data": {}, "content": [
                { "nodeType": "text", "value": "How ", "marks": [], "data": {} },
                { "nodeType": "text", "value": "categories and tags", "marks": [{ "type": "bold" }], "data": {} },
                { "nodeType": "text", "value": " are referenced: by name, ID or UUID", "marks": [], "data": {} }
              ] }
            ] },
            { "nodeType": "list-item", "data": {}, "content": [
              { "nodeType": "paragraph", "data": {}, "content": [
                { "nodeType": "text", "value": "How ", "marks": [], "data": {} },
                { "nodeType": "text", "value": "media", "marks": [{ "type": "bold" }], "data": {} },
                { "nodeType": "text", "value": " is uploaded and linked", "marks": [], "data": {} }
              ] }
            ] },
            { "nodeType": "list-item", "data": {}, "content": [
              { "nodeType": "paragraph", "data": {}, "content": [
                { "nodeType": "text", "value": "What ", "marks": [], "data": {} },
                { "nodeType": "text", "value": "draft", "marks": [{ "type": "bold" }], "data": {} },
                { "nodeType": "text", "value": " and ", "marks": [], "data": {} },
                { "nodeType": "text", "value": "published", "marks": [{ "type": "bold" }], "data": {} },
                { "nodeType": "text", "value": " mean", "marks": [], "data": {} }
              ] }
            ] }
          ] },
          { "nodeType": "paragraph", "data": {}, "content": [
            { "nodeType": "text", "value": "Read the ", "marks": [], "data": {} },
            { "nodeType": "hyperlink", "data": { "uri": "https://example.com/docs/spec-format" }, "content": [
              { "nodeType": "text", "value": "publishing spec format", "marks": [], "data": {} }
            ] },
            { "nodeType": "text", "value": " for the field types every connector maps to.", "marks": [], "data": {} }
          ] },
          { "nodeType": "embedded-asset-block", "content": [], "data": {
            "target": { "sys": { "id": "{diagramAssetId}", "type": "Link", "linkType": "Asset" } }
          } },
          { "nodeType": "heading-2", "data": {}, "content": [
            { "nodeType": "text", "value": "A small example", "marks": [], "data": {} }
          ] },
          { "nodeType": "paragraph", "data": {}, "content": [
            { "nodeType": "text", "value": "const status = 'draft';\nconsole.log(`Publishing as ${status}`);", "marks": [{ "type": "code" }], "data": {} }
          ] },
          { "nodeType": "paragraph", "data": {}, "content": [
            { "nodeType": "text", "value": "The post stays a draft until someone confirms that it should go live.", "marks": [], "data": {} }
          ] }
        ]
      }
    }
  }
}
```

Tell the user, with the dry run:

- `featuredImageAlt` became the cover asset's title; no entry field holds it.
- The code block lost its fence and `js` language; it is one `code`-marked
  paragraph.
- `{coverAssetId}` and `{diagramAssetId}` are filled from the asset responses.
- The entry will be a draft. Publishing is a later, separate question.

**Second run**, the slug query returns the entry: the same body goes as
`PUT {base}/entries/{entryId}` with `X-Contentful-Version: <sys.version>`,
merged over the existing fields, with the existing asset IDs reused. It needs
its own yes.

**Going live**, only after a separate yes:
`PUT {base}/assets/{coverAssetId}/published`,
`PUT {base}/assets/{diagramAssetId}/published`, then
`PUT {base}/entries/{entryId}/published`, each with
`Authorization: Bearer ****` and its own `X-Contentful-Version`.

## Failure modes

| Status | Error `sys.id` | Usual cause |
| --- | --- | --- |
| 400 | `BadRequest`, `InvalidQuery` | Malformed body, or a field query without `content_type`; `limit` above 1000. |
| 401 | `AccessTokenInvalid` | `CONTENTFUL_MANAGEMENT_TOKEN` unset, mistyped or revoked. |
| 403 | `AccessDenied` | The token's user lacks a role that can edit this space or environment. |
| 404 | `NotFound` | Wrong space or environment ID, wrong content type ID, or an EU space sent to the US host. |
| 409 | `VersionMismatch` | `X-Contentful-Version` missing or stale. Read the entry again, re-show the change, confirm, retry once. |
| 422 | `ValidationFailed`, `InvalidEntry`, `UnknownField` | A required field missing, a value breaking a field validation, a field ID not in the content type, or a Rich Text node the field does not allow. Read `details`. |
| 429 | `RateLimitExceeded` | Over the rate limit; wait for `X-Contentful-RateLimit-Reset` seconds. |
| 500 | `ServerError` | Contentful-side failure. Transient; retry at most twice. |
| 502 | `Hibernated` | An inactive space waking up; retry shortly. |
| 204, but no `file.url` | none | Asset processing not finished or failed. Read the asset again before linking or publishing. |
| Upload gone | none | The upload was not attached and processed within 24 hours. Upload again. |
