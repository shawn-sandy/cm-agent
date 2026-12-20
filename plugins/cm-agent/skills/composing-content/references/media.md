# Media

Files the author attaches go into the CMS's own library: the WordPress media
library, or the site's assets folder for a git-based site. The composer never
hosts a file anywhere else. `content.json` stores what the CMS gives back.

## Contents

- The rule: say where, then ask
- Before the upload
- WordPress
- Git-based sites (Astro)
- Audio and video
- Recording the result
- Failure modes

## The rule: say where, then ask

Uploading is outward-facing. Before any upload or copy:

1. Name the file, its size, and exactly where it will go
   ("`photo.jpg`, 10 KB, to the media library of `https://example.com`" or
   "to `src/assets/blog/` in this repo").
2. Wait for a clear yes.
3. Only then upload or copy.

A yes covers the files named in that question, not later ones. If the author
says no, keep the block with its local path; the preview still works.

## Before the upload

The block can exist before the file is uploaded. Set `src` to the local path,
relative to `content.json`:

```json
{ "op": "insert", "type": "image", "where": "above", "anchor": "b3",
  "fields": { "src": "attachments/photo.jpg", "alt": "Raised beds at sunrise" } }
```

The preview inlines a local file, so the author sees the image straight away.
Alt text is still required at this point. Uploading can wait until the author
is happy with the post; it must happen before
`validate-content.mjs --target wordpress` will pass.

## WordPress

Auth, the base URL and the masked dry-run format come from the WordPress
connector guide in `publishing-content` (an application password sent as Basic
auth, with the env var names from `cms-publish.json`). Read the credentials
from the environment. Never print them.

Upload the raw bytes:

```text
POST {baseUrl}/media
Authorization: Basic ****
Content-Type: image/jpeg
Content-Disposition: attachment; filename="photo.jpg"

<the file's bytes>
```

A `201` response is the new attachment. Take three things from it:

| Response field | Goes to |
| --- | --- |
| `id` | `mediaId` |
| `source_url` | `src` |
| `media_details.width`, `media_details.height` | `width`, `height` (images) |

Then set the alt text on the attachment as well, so the library copy is
accessible wherever else it is used:

```text
POST {baseUrl}/media/{id}
Content-Type: application/json

{ "alt_text": "Raised beds at sunrise" }
```

In plain JavaScript:

```js
const auth = 'Basic ' + Buffer.from(`${process.env.WP_USER}:${process.env.WP_APP_PASSWORD}`).toString('base64');
const res = await fetch(`${baseUrl}/media`, {
  method: 'POST',
  headers: { Authorization: auth, 'Content-Type': 'image/jpeg', 'Content-Disposition': 'attachment; filename="photo.jpg"' },
  body: await readFile('attachments/photo.jpg'),
});
if (res.status !== 201) throw new Error(`Upload failed: ${res.status}`);
const media = await res.json();
```

Before uploading, look for the file by name
(`GET {baseUrl}/media?search=photo`) and reuse an existing attachment rather
than creating a duplicate. Ask the author if the match is unclear.

## Git-based sites (Astro)

There is no upload. Copy the file into the content type's assets folder and
point the block at it with a path relative to the post file.

1. Find the folder. Use the content type's `path` in `cms-publish.json`. If the
   site keeps images beside posts, copy there; if it has a shared folder such
   as `src/assets/`, use that. Follow what existing posts do.
2. Name the destination and get a yes, as above.
3. Copy the file. Do not overwrite an existing file of the same name without
   asking.
4. Set `src` to the path from the post to the file (`./photo.jpg` or
   `../../assets/blog/photo.jpg`). There is no `mediaId`.

The copy is part of the same commit as the post, which `publishing-content`
makes after its own dry run and confirmation.

## Audio and video

- An audio or video **file** follows the same flow as an image: the WordPress
  `POST /media` request with the file's own content type (`audio/mpeg`,
  `video/mp4`), or a copy into the assets folder. Record `mediaId` and `src` on
  the audio block.
- A video **link** (YouTube or Vimeo) needs no upload. It is a `video` block
  with a `url`.
- The first component set has no block for a self-hosted video file. Offer to
  upload it to YouTube or Vimeo outside this skill and use the link, or keep it
  for a later component.

## Recording the result

After a successful upload, write the result into the block with one edit, then
re-validate and re-render:

```bash
node scripts/content-model.mjs apply content.json '{"op":"update","id":"b8","fields":{"src":"https://example.com/wp-content/uploads/2026/12/photo.jpg","mediaId":101,"width":640,"height":427}}'
```

Tell the author the block ID and the media ID. The preview now shows the image
from the uploaded URL, which proves the file is where the post will look for
it.

For a gallery, update the whole `images` array with each item's `src` and
`mediaId`.

## Failure modes

| What happens | Cause | Do |
| --- | --- | --- |
| `401` | Wrong or missing application password | Stop. Ask the author to check the env vars named in `cms-publish.json`. |
| `401` with correct credentials, on an `http://` site | WordPress only accepts application passwords over HTTPS, or when the site's environment type is `local` | Use the site's `https://` address. For a local test site, set `WP_ENVIRONMENT_TYPE` to `local`. |
| `403` | The user cannot upload files | Stop. The account needs the author role or higher. |
| `413` | File larger than the site allows | Say the limit if the response gives it; offer to resize. |
| `500` with "not allowed to upload this file type" | Blocked file type | Convert the file (for example HEIC to JPEG) and ask again. |
| Upload worked, preview shows no image | The site is not reachable from where the preview is viewed | The block is still correct. Say so, and keep the recorded ID and URL. |
