# Drupal connector

Publishes a draft to Drupal 11 through the core JSON:API module, over the
`rest` transport. Facts checked 2026-12-20 against the official Drupal
documentation:

- [JSON:API module guide](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module)
- [API overview](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/api-overview)
- [Core concepts](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/core-concepts)
- [Fetching resources (GET)](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/fetching-resources-get)
- [Creating new resources (POST)](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/creating-new-resources-post)
- [Updating existing resources (PATCH)](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/updating-existing-resources-patch)
- [Filtering](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/filtering)
- [File uploads](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/file-uploads)
- [Security considerations](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/security-considerations)
- [What JSON:API doesn't do](https://www.drupal.org/docs/core-modules-and-themes/core-modules/jsonapi-module/what-jsonapi-doesnt-do)
- [HTTP Basic Auth module overview](https://www.drupal.org/docs/8/core/modules/basic_auth/overview)
- [Simple OAuth](https://www.drupal.org/project/simple_oauth) (supports `^10.3 || ^11`)
- [JSON:API entry point controller, 11.x](https://api.drupal.org/api/drupal/core%21modules%21jsonapi%21src%21Controller%21EntryPoint.php/11.x)
- [Issue 2799909: filtering on the path alias](https://www.drupal.org/project/jsonapi/issues/2799909)
- [Core release schedule](https://www.drupal.org/about/core/policies/core-release-cycles/schedule)
  (11.5.x is the current Drupal 11 minor)

Use a test instance only, never a live site.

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

JSON:API is part of Drupal core. Enabling it gives a full API for every entity
type and bundle, but **read-only mode is on by default**. Writes need the site
admin to select "Accept all JSON:API create, read, update, and delete
operations." at `/admin/config/services/jsonapi`. Without it every POST and
PATCH fails.

Environment variables (names only; never print or store their values):

| Variable | Holds |
| --- | --- |
| `DRUPAL_URL` | Site root, e.g. `https://example.com` or `http://localhost` |
| `DRUPAL_USER` | Username of a test account allowed to create article content |
| `DRUPAL_PASSWORD` | That account's password |
| `DRUPAL_TOKEN` | OAuth access token (production, instead of the two above) |

**Local testing: Basic Auth.** Enable the core `basic_auth` module. It takes a
username and password from the request and authenticates them against Drupal.
Send `Authorization: Basic base64(DRUPAL_USER:DRUPAL_PASSWORD)`. Spec:
`{ "type": "basic", "envVars": ["DRUPAL_USER", "DRUPAL_PASSWORD"] }`. Use a
dedicated test account, not an administrator.

**Production: OAuth.** The JSON:API guide points to the contributed
`simple_oauth` module, which turns Drupal into an OAuth 2.0 server. Tokens come
from `/oauth/token` and are sent as `Authorization: Bearer <token>`. This skill
does not run the OAuth flow: the user obtains the token and puts it in
`DRUPAL_TOKEN`. Spec: `{ "type": "oauth", "envVars": ["DRUPAL_TOKEN"] }`.
Prefer a client scoped to the content types it publishes.

Every request also sends `Accept: application/vnd.api+json`. Every POST and
PATCH with a JSON body sends `Content-Type: application/vnd.api+json`, not
`application/json`.

## Content model discovery

URLs follow `/jsonapi/{entity_type_id}/{bundle_id}[/{entity_uuid}]` and are
always prefixed by `/jsonapi`. The `id` is always the entity's UUID, never its
numeric ID.

1. `GET {DRUPAL_URL}/jsonapi` returns the entry point: one link per resource
   type collection, keyed by resource type (`node--article`, `node--page`,
   `taxonomy_term--tags`, `media--image`, `file--file`, …). Content types are
   the `node--<type>` keys.
2. Resource type names are `entity_type--bundle`, so the article content type
   is `node--article` at `/jsonapi/node/article`. In the spec, `resource` is
   the path after `/jsonapi`: `node/article`.
3. To see a type's fields, fetch one existing node:
   `GET /jsonapi/node/article`. Plain values appear under
   `attributes`; entity references (author, tags, images, media) appear under
   `relationships`. Note the `body.format` value it uses.
4. When the site has no nodes yet, ask the user for the field list, or read
   the field configuration in the site's exported config if the code is local.

## Field mapping

| Drupal field | Where in the payload | Spec type |
| --- | --- | --- |
| `title` | `attributes.title` | `string` |
| `body` | `attributes.body` as `{ value, format, summary }` | `richtext` |
| `body.summary` | inside `attributes.body` | takes the draft's `excerpt` |
| `field_slug` (site-added plain text field) | `attributes.field_slug` | `string` |
| `status` | `attributes.status` | `boolean`, default `false` |
| `created` | `attributes.created` | `datetime` |
| `field_tags` | `relationships.field_tags.data[]` | `array` with `items: reference` |
| `field_image` | `relationships.field_image.data` | `image` |
| media reference fields | `relationships.<field>.data` | `reference` |
| `uid` | `relationships.uid.data` | `reference` |

Entity references must go under `relationships`, never `attributes`. Each is a
resource identifier: `{ "type": "taxonomy_term--tags", "id": "<uuid>" }`.
Multi-value fields take an array of identifiers.

**Taxonomy terms.** Resolve each name to a UUID first:
`GET /jsonapi/taxonomy_term/tags?filter[name]=cms`. If no term matches, ask
before creating one (`POST /jsonapi/taxonomy_term/tags`). The standard article
type has `field_tags` only; map the draft's `categories` to a vocabulary only
if the site has a field for it, otherwise say they were dropped.

## Body format

The body is HTML wrapped in a text-format object:

```json
"body": {
  "value": "<h2>Why one draft</h2><p>…</p>",
  "format": "basic_html",
  "summary": "What it takes to publish one Markdown draft to four different CMSes."
}
```

Convert the Markdown body to HTML: headings to `<h2>`, lists to `<ul><li>`,
links to `<a href>`, fenced code to `<pre><code class="language-js">`, with
`<`, `>` and `&` escaped inside code. `format` is a text format machine name
that the publishing account may use. Copy the one an existing node uses; if
unsure, ask. A format that strips tags the body needs (code, images) silently
loses content, so show the converted body at dry run.

## Media

Two documented ways, both ending in a UUID that a relationship points at.

**Image field on the node (`field_image`).** Upload the binary to the field's
endpoint before creating the node:

```
POST {DRUPAL_URL}/jsonapi/node/article/field_image
Accept: application/vnd.api+json
Content-Type: application/octet-stream
Content-Disposition: file; filename="connector-cover.png"
Authorization: Basic ****

<binary file contents>
```

The new file's UUID is `data.id` in the response. Reference it, with alt text
in `meta`:

```json
"field_image": { "data": { "type": "file--file", "id": "<file-uuid>",
  "meta": { "alt": "Four labelled boxes connected to one Markdown file" } } }
```

Send the raw bytes; a JavaScript Buffer serialized as JSON creates a broken
file. The official upload example also sends `X-CSRF-Token` from
`/session/token`; add it if the site rejects the upload without one.

**Media entities.** When the field references media instead of files, upload
to the media type's source field (`POST /jsonapi/media/image/field_media_image`),
then create the media entity (`POST /jsonapi/media/image`) with that file in
its `field_media_image` relationship, then reference the media UUID
(`media--image`) from the node.

**Inline images in the body** have no field. List them at dry run and ask:
upload each one as above and use the returned file's URL as `src`, or keep an
existing hosted URL.

## Create or update

JSON:API cannot filter on the path alias: the alias is not a stored field, and
filtering on `path.alias` returns 400 (issue 2799909). The lookup key is a
unique plain text `field_slug` on the content type. If the type has no such
field, ask the user to add one, or for the node's UUID; do not guess from the
title.

1. Find:

   ```
   GET {DRUPAL_URL}/jsonapi/node/article?filter[field_slug]=shipping-a-cms-connector
   Accept: application/vnd.api+json
   Authorization: Basic ****
   ```

   JSON:API returns nothing for resources the account may not see, so use an
   account that can view unpublished content, or a draft can look missing and
   be created twice.
2. No match: create with `POST /jsonapi/node/article`. Omit `id`; Drupal
   generates the UUID. Success is 201 with the node in the body.
3. One match: this is an **update**. Show what changes and confirm it
   separately, then send
   `PATCH /jsonapi/node/article/<uuid>` with `type`, the required `id`, and
   only the attributes and relationships that change. Success is 200 with the
   updated node. To remove a relationship, the PATCH guide sets it to
   `"data": {}`.
4. More than one match: stop and ask which node is meant.

A site with the contributed Decoupled Router module can resolve an existing
path alias to its entity. It is not core; use it only if the site has it.

## Read back

```
GET {DRUPAL_URL}/jsonapi/node/article/<uuid>?include=field_tags,field_image
Accept: application/vnd.api+json
Authorization: Basic ****
```

Compare `attributes.title`, `attributes.body.value`, `attributes.field_slug`,
`attributes.status` (still `false`) and the relationship UUIDs with the dry
run. Report the UUID and the node's `links.self.href`.

## Going live

Every create and update sends `"status": false`, so the node is unpublished.
Publishing is a separate, separately confirmed request after the read-back
matches. Say plainly that the node becomes publicly visible:

```
PATCH {DRUPAL_URL}/jsonapi/node/article/<uuid>
Accept: application/vnd.api+json
Content-Type: application/vnd.api+json
Authorization: Basic ****

{ "data": { "type": "node--article", "id": "<uuid>",
  "attributes": { "status": true } } }
```

Sites with content moderation workflows may control publishing through
`moderation_state` instead; if an existing node shows that attribute, ask
before changing either.

## Dry run example

For `tests/fixtures/publish/draft.md` against the fixture spec, on a test
instance at `http://localhost`. Nothing below is sent until the user says yes.

1. `GET /jsonapi/node/article?filter[field_slug]=shipping-a-cms-connector`:
   assume no match, so this is a create.
2. `GET /jsonapi/taxonomy_term/tags?filter[name]=cms`, then `publishing`,
   then `agents`. Any missing term is listed and asked about.
3. `categories: [Engineering]` has no field on the standard article type:
   dropped, and said so.
4. Upload `./images/connector-cover.png` to
   `POST /jsonapi/node/article/field_image` (shown in Media).
5. Inline image `./images/connector-diagram.png`: listed, and asked about.
6. Create the node:

```
POST http://localhost/jsonapi/node/article
Accept: application/vnd.api+json
Content-Type: application/vnd.api+json
Authorization: Basic ****
```

```json
{
  "data": {
    "type": "node--article",
    "attributes": {
      "title": "Shipping a CMS connector: notes from the first build",
      "field_slug": "shipping-a-cms-connector",
      "status": false,
      "body": {
        "value": "<h2>Why one draft</h2>\n<p>Every CMS stores a post differently, but the writing starts in the same place:\na Markdown file with frontmatter. This draft is the shared test input for every\nconnector guide.</p>\n<h2>What changes per CMS</h2>\n<ul>\n<li>The <strong>body format</strong>: HTML, Markdown, blocks JSON or rich-text JSON</li>\n<li>How <strong>categories and tags</strong> are referenced: by name, ID or UUID</li>\n<li>How <strong>media</strong> is uploaded and linked</li>\n<li>What <strong>draft</strong> and <strong>published</strong> mean</li>\n</ul>\n<p>Read the <a href=\"https://example.com/docs/spec-format\">publishing spec format</a> for the\nfield types every connector maps to.</p>\n<p><img src=\"<uploaded-diagram-url>\" alt=\"A diagram of one draft going to four CMSes\"></p>\n<h2>A small example</h2>\n<pre><code class=\"language-js\">const status = 'draft';\nconsole.log(`Publishing as ${status}`);\n</code></pre>\n<p>The post stays a draft until someone confirms that it should go live.</p>",
        "format": "basic_html",
        "summary": "What it takes to publish one Markdown draft to four different CMSes."
      }
    },
    "relationships": {
      "field_tags": {
        "data": [
          { "type": "taxonomy_term--tags", "id": "<uuid-of-cms>" },
          { "type": "taxonomy_term--tags", "id": "<uuid-of-publishing>" },
          { "type": "taxonomy_term--tags", "id": "<uuid-of-agents>" }
        ]
      },
      "field_image": {
        "data": {
          "type": "file--file",
          "id": "<uuid-of-connector-cover>",
          "meta": { "alt": "Four labelled boxes connected to one Markdown file" }
        }
      }
    }
  }
}
```

The `<…>` placeholders are filled from steps 2, 4 and 5 before sending. The
same request from a script:

```js
const auth = Buffer.from(
  `${process.env.DRUPAL_USER}:${process.env.DRUPAL_PASSWORD}`,
).toString('base64');
const res = await fetch(`${process.env.DRUPAL_URL}/jsonapi/node/article`, {
  method: 'POST',
  headers: {
    Accept: 'application/vnd.api+json',
    'Content-Type': 'application/vnd.api+json',
    Authorization: `Basic ${auth}`,
  },
  body: JSON.stringify(payload),
});
```

At dry run, print the headers as `Authorization: Basic ****`.

## Failure modes

| Status | Usual cause |
| --- | --- |
| 401 | `DRUPAL_USER`/`DRUPAL_PASSWORD` or `DRUPAL_TOKEN` unset or wrong, or `basic_auth` (or `simple_oauth`) not enabled. |
| 403 | The account lacks the create or edit permission for the type, or the field. Also a GET on a collection the account may not list. |
| 405 | Read-only mode is still on: "JSON:API is configured to accept only read operations." Turn it off at `/admin/config/services/jsonapi`. |
| 404 | Wrong `entity_type/bundle` in `resource`, a numeric ID used instead of a UUID, or JSON:API not enabled. |
| Other 4xx on POST or PATCH | Check `Content-Type` first: JSON:API needs `application/vnd.api+json` (`application/octet-stream` for uploads), not `application/json`. |
| 400 | Filter on a field that does not exist or cannot be filtered (`path.alias`), or a malformed query. |
| 422 | Entity validation failed: a required field missing, a text format the account may not use, or a reference to the wrong vocabulary or type. |
| Error "relationship fields were provided as attributes" | A reference such as `field_tags` was put under `attributes`; move it to `relationships`. |
| 201 but the node is missing on read | Read with an account that cannot view unpublished content; read with the publishing account. |
| Two nodes after a second run | The slug lookup ran as an account that could not see the draft. |
