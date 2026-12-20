# WordPress connector

Publishes a Markdown draft to WordPress through the core REST API, namespace
`wp/v2`, with an application password over Basic Auth (`rest` transport,
`basic` auth). Application passwords ship with WordPress 5.6 and later. On the
host itself, `wp post create` (`cli`) is the fallback.

Facts checked 2026-12-20 against the official documentation:

- REST API handbook: [Authentication](https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/),
  [Discovery](https://developer.wordpress.org/rest-api/using-the-rest-api/discovery/),
  [Global parameters](https://developer.wordpress.org/rest-api/using-the-rest-api/global-parameters/)
- REST API reference: [Posts](https://developer.wordpress.org/rest-api/reference/posts/),
  [Post Types](https://developer.wordpress.org/rest-api/reference/post-types/),
  [Categories](https://developer.wordpress.org/rest-api/reference/categories/),
  [Tags](https://developer.wordpress.org/rest-api/reference/tags/),
  [Media](https://developer.wordpress.org/rest-api/reference/media/)
- [Application Passwords integration guide](https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/)
- Code reference: [WP_REST_Posts_Controller::get_item_schema](https://developer.wordpress.org/reference/classes/wp_rest_posts_controller/get_item_schema/),
  [get_collection_params](https://developer.wordpress.org/reference/classes/wp_rest_posts_controller/get_collection_params/),
  [sanitize_post_statuses](https://developer.wordpress.org/reference/classes/wp_rest_posts_controller/sanitize_post_statuses/),
  [create_item_permissions_check](https://developer.wordpress.org/reference/classes/wp_rest_posts_controller/create_item_permissions_check/),
  [get_post](https://developer.wordpress.org/reference/classes/wp_rest_posts_controller/get_post/),
  [WP_REST_Attachments_Controller](https://developer.wordpress.org/reference/classes/wp_rest_attachments_controller/),
  [rest_authorization_required_code](https://developer.wordpress.org/reference/functions/rest_authorization_required_code/),
  [block editor data flow](https://developer.wordpress.org/block-editor/explanations/architecture/data-flow/)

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

Three environment variables, names only in `cms-publish.json`:

| Variable | Holds |
|----------|-------|
| `WP_URL` | The site root, e.g. `https://example.com`. No trailing slash. |
| `WP_USER` | The WordPress username the password belongs to. |
| `WP_APP_PASSWORD` | An application password for that user. |

The spec lists all three in `auth.envVars` with `auth.type: basic`.
`transport.baseUrl` is `{WP_URL}/wp-json/wp/v2`. If the committed `baseUrl`
and `WP_URL` name different sites, stop and ask which one is meant.

**Creating the password.** In wp-admin, open Users, then the user's Edit User
page, and add a new application password under Application Passwords. It is 24
letters and digits, shown in groups of four; it works with or without the
spaces. Tell the user to put it straight into `WP_APP_PASSWORD`, never into the
chat. Use a test site, and a user whose role can create posts and, if new
terms may be needed, create terms.

**Availability.** By default application passwords are available only on sites
served over HTTPS. A local test site on plain HTTP may need the
`wp_is_application_passwords_available` filter turned on by its owner. Say
so; do not change the site.

**The header.** Basic Auth per RFC 7617 over `https://`:

```
Authorization: Basic base64(WP_USER:WP_APP_PASSWORD)
```

Build the header in code from the environment. Never print the encoded
value: Base64 is an encoding, not encryption. Dry runs show
`Authorization: Basic ****`.

**Finding the API root.** The root is `{WP_URL}/wp-json/`. A site without
pretty permalinks does not serve `/wp-json/`; a `HEAD` request to the site
returns a `Link` header with `rel="https://api.w.org/"` that points at
`?rest_route=/` instead. Use whichever root that header names.

## Content model discovery

Post types come from:

```
GET {WP_URL}/wp-json/wp/v2/types?context=edit
```

Each entry carries `slug`, `rest_base` and `rest_namespace`; `supports` and
`viewable` appear only in the `edit` context. The `resource` in
`cms-publish.json` is the type's `rest_base` (`posts` for posts, `pages` for
pages, a custom type's own base). `taxonomies` lists which term fields the
type accepts, so a type without `category` takes no `categories` field.

The writable fields of a post are the create arguments on the Posts reference:
`date`, `date_gmt`, `slug`, `status`, `password`, `title`, `content`, `author`,
`excerpt`, `featured_media`, `comment_status`, `ping_status`, `format`, `meta`,
`sticky`, `template`, `categories`, `tags`. Custom types and plugins add or
remove fields. For those, start from the API root `{WP_URL}/wp-json/`, the
route the handbook uses for further discovery, and confirm the field list
with the user before writing the spec.

## Field mapping

| WordPress field | Spec type | From the draft | Notes |
|-----------------|-----------|----------------|-------|
| `title` | `string` | `title` | An object on read (`raw`, `rendered`), a plain string on write. |
| `slug` | `string` | `slug` | Also the lookup key for create or update. |
| `content` | `richtext` | Markdown body | Sent as HTML. See Body format. |
| `excerpt` | `text` | `excerpt` | An object on read, a string on write. |
| `status` | `string` | not in draft | `draft` by default. One of `publish`, `future`, `draft`, `pending`, `private`. |
| `categories` | `array` (`items: number`) | `categories` | Term IDs, not names. |
| `tags` | `array` (`items: number`) | `tags` | Term IDs, not names. |
| `featured_media` | `image` | `featuredImage` | The media ID from `POST /media`. |
| media `alt_text` | (on the media item) | `featuredImageAlt` | Set on the media item, not the post. |
| `date` | `datetime` | `pubDate`, if present | Site time zone; `date_gmt` for UTC. |

**Terms: names to IDs.** For each category name:

```
GET {baseUrl}/categories?search=Engineering&per_page=100
```

Take the result whose `name` matches exactly, case and all, and use its `id`.
Do the same against `/tags`. `slug` is also a filter (`?slug=engineering`) when
the draft holds slugs rather than names.

If a name has no match, **ask before creating the term**. A new category or tag
is public site structure, not part of the post. Offer the three choices: create
it, map it to an existing term the user names, or drop it. To create:

```
POST {baseUrl}/categories
{ "name": "Engineering" }
```

`name` is required; `slug` and (for categories) `parent` are optional. Use the
`id` from the response. Show term creation in the dry run as its own request.

## Body format

WordPress stores `content` as HTML. The block editor serializes blocks into
HTML with comment delimiters such as `<!-- wp:image -->`. Convert the Markdown
body to plain HTML and send that; do not invent block delimiters.

Conversion rules for the agent, since the repository ships no converter:

- `##` headings to `<h2>`, and so on. Do not add an `<h1>`: the title is
  rendered by the theme.
- Paragraphs to `<p>`, lists to `<ul>`/`<ol>` with `<li>`, `**bold**` to
  `<strong>`, links to `<a href>`.
- Fenced code to `<pre><code class="language-js">`, with `<`, `>` and `&`
  escaped inside it.
- Inline images: upload each local file first (see Media), then write
  `<img src="{source_url}" alt="…">` with the returned `source_url`. Never
  leave a relative path such as `./images/x.png` in the body.

Show the converted HTML in full at dry run. Whether the block editor later
opens it as blocks or as classic content is a live-check item, not something to
promise.

## Media

Upload each local image to the media library, then link it by ID.

```
POST {baseUrl}/media
Authorization: Basic ****
Content-Type: image/png
Content-Disposition: attachment; filename="connector-cover.png"

<raw file bytes>
```

A raw body needs both `Content-Type` and `Content-Disposition` with a
filename; without them WordPress returns 400 (`rest_upload_no_content_type`,
`rest_upload_no_content_disposition`, `rest_upload_invalid_disposition`).
A `multipart/form-data` upload is the other accepted form.

The response holds `id` and `source_url`. Set the alt text with a second
request, then use the `id` as the post's `featured_media`:

```
POST {baseUrl}/media/{id}
Content-Type: application/json

{ "alt_text": "Four labelled boxes connected to one Markdown file" }
```

Before uploading, check whether the same file is already in the library
(`GET {baseUrl}/media?search=connector-cover`). On a second run reuse the
existing ID rather than uploading a duplicate, and say which you did.

## Create or update

Find the post by slug first, across every status:

```
GET {baseUrl}/posts?slug=shipping-a-cms-connector&status=any&context=edit
```

`status` defaults to `publish` on a list request, so without `status=any` an
existing draft is invisible and a second run would create a duplicate. Any
status other than `publish` needs the `edit_posts` capability; otherwise the
API returns `rest_forbidden_status`.

- **No match** — create:

  ```
  POST {baseUrl}/posts
  ```

- **One match** — this is an **update**, not a publish. Tell the user the post
  exists, show its ID, current status and `modified` date, and the fields that
  will change. Get a separate yes, then:

  ```
  POST {baseUrl}/posts/{id}
  ```

  On update, leave `status` out of the body so the post keeps its current
  status. Changing status is Going live, below.
- **More than one match** — should not happen, since a slug is unique to its
  post type. Stop and ask which post is meant.

Use `POST` for updates; it is the method the Posts reference documents for
`/posts/{id}`.

## Read back

Read the record by the ID the write returned, in the edit context:

```
GET {baseUrl}/posts/{id}?context=edit
```

`context=edit` returns `title.raw`, `content.raw` and `excerpt.raw`, the values
as stored, next to the `rendered` ones. Compare against the dry run:

- `title.raw`, `content.raw`, `excerpt.raw` match what was sent.
- `slug` equals the requested slug; the next run finds the post by it.
- `status` is `draft` (or the post's previous status, on an update).
- `categories`, `tags` and `featured_media` hold the IDs that were sent.

Report the post ID and its `link`, the URL WordPress gives the post.

## Going live

The default is a draft. Nothing in this guide sends `"status": "publish"`
without its own, separate confirmation, after the draft has been read back.

Say plainly that the post will be publicly visible at its `link`, then:

```
POST {baseUrl}/posts/{id}
Content-Type: application/json

{ "status": "publish" }
```

`future` with a `date` schedules it instead; that is still going live and
needs the same confirmation. `pending` (awaiting review) and `private` are not
public, but say what each means rather than choosing for the user. Read the
post back again and report its `status` and `link`.

## Dry run example

The shared draft `tests/fixtures/publish/draft.md` against
`tests/fixtures/publish/wordpress/cms-publish.json`, on the first run (no
existing post). Term and media IDs are illustrative; the real ones come from
the lookups. Nothing is sent.

```
1. GET https://example.com/wp-json/wp/v2/posts?slug=shipping-a-cms-connector&status=any&context=edit
   Authorization: Basic ****
   -> []   (no existing post: create)

2. GET https://example.com/wp-json/wp/v2/categories?search=Engineering&per_page=100
   GET https://example.com/wp-json/wp/v2/tags?search=cms&per_page=100
   GET https://example.com/wp-json/wp/v2/tags?search=publishing&per_page=100
   GET https://example.com/wp-json/wp/v2/tags?search=agents&per_page=100
   Authorization: Basic ****
   -> Engineering = 4, cms = 11, publishing = 12; "agents" not found:
      ask before POST /tags {"name":"agents"}  (assume created as 13)

3. POST https://example.com/wp-json/wp/v2/media
   Authorization: Basic ****
   Content-Type: image/png
   Content-Disposition: attachment; filename="connector-cover.png"
   <bytes of images/connector-cover.png>
   -> id 101

   POST https://example.com/wp-json/wp/v2/media/101
   Authorization: Basic ****
   Content-Type: application/json
   {"alt_text":"Four labelled boxes connected to one Markdown file"}

4. POST https://example.com/wp-json/wp/v2/media
   Authorization: Basic ****
   Content-Type: image/png
   Content-Disposition: attachment; filename="connector-diagram.png"
   <bytes of images/connector-diagram.png>
   -> id 102, source_url https://example.com/wp-content/uploads/connector-diagram.png

5. POST https://example.com/wp-json/wp/v2/posts
   Authorization: Basic ****
   Content-Type: application/json
```

Body of request 5:

```json
{
  "title": "Shipping a CMS connector: notes from the first build",
  "slug": "shipping-a-cms-connector",
  "status": "draft",
  "excerpt": "What it takes to publish one Markdown draft to four different CMSes.",
  "categories": [4],
  "tags": [11, 12, 13],
  "featured_media": 101,
  "content": "<h2>Why one draft</h2>\n<p>Every CMS stores a post differently, but the writing starts in the same place:\na Markdown file with frontmatter. This draft is the shared test input for every\nconnector guide.</p>\n<h2>What changes per CMS</h2>\n<ul>\n<li>The <strong>body format</strong>: HTML, Markdown, blocks JSON or rich-text JSON</li>\n<li>How <strong>categories and tags</strong> are referenced: by name, ID or UUID</li>\n<li>How <strong>media</strong> is uploaded and linked</li>\n<li>What <strong>draft</strong> and <strong>published</strong> mean</li>\n</ul>\n<p>Read the <a href=\"https://example.com/docs/spec-format\">publishing spec format</a> for the\nfield types every connector maps to.</p>\n<p><img src=\"https://example.com/wp-content/uploads/connector-diagram.png\" alt=\"A diagram of one draft going to four CMSes\"></p>\n<h2>A small example</h2>\n<pre><code class=\"language-js\">const status = 'draft';\nconsole.log(`Publishing as ${status}`);\n</code></pre>\n<p>The post stays a draft until someone confirms that it should go live.</p>"
}
```

Dropped fields: `featuredImageAlt` goes to the media item, not the post. The
confirmation names the destination (`WP_URL`, here `https://example.com`), the
new tag, two uploads and `status: draft`.

On a second run, request 1 returns one post (say ID 57). The dry run then
shows `POST https://example.com/wp-json/wp/v2/posts/57` with the same body
minus `status`, reuses media 101 and 102 when they are found, and asks for the
update separately.

## Failure modes

| Status | Code or symptom | Usual cause |
|--------|-----------------|-------------|
| 401 | `rest_cannot_create`, `rest_forbidden_status` | Not authenticated: `WP_USER` or `WP_APP_PASSWORD` unset or wrong, or application passwords unavailable (plain HTTP). 401 means WordPress saw no logged-in user. |
| 403 | `rest_cannot_create`, `rest_cannot_assign_term`, `rest_forbidden_status` | Authenticated, but the user's role lacks the capability: creating posts, assigning or creating terms, or listing non-published posts. |
| 400 | `rest_post_exists` | An `id` was sent on create. Use `POST /posts/{id}` to update. |
| 400 | An error naming a field | The spec and the site disagree on a field or its type. Re-run **writing-publish-specs**; do not patch the payload. |
| 400 | `rest_upload_no_content_type`, `rest_upload_no_content_disposition`, `rest_upload_invalid_disposition` | A raw media upload is missing a header or the filename. |
| 404 | `rest_post_invalid_id` | The post ID from the lookup is wrong or the post was deleted. Look it up by slug again. |
| 404 | HTML page instead of JSON | `/wp-json/` is not served (no pretty permalinks). Use the `?rest_route=` root from the `Link` header. |
| 412 | `rest_upload_hash_mismatch` | A `Content-MD5` header did not match the file. |
| 500 | `rest_upload_file_error`, `rest_upload_sideload_error`, `rest_upload_unknown_error` | The server could not store the upload: disk, permissions or file type. Report it; do not retry. |
| Success twice | Two posts with the same title | The slug lookup missed the first post, usually because `status=any` was left out. Delete nothing; report both IDs and ask. |
