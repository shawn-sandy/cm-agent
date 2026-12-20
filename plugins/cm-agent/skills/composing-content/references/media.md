# Media

Nothing touches the CMS until the author says publish. While composing, an
attached file stays in a `media/` folder beside `content.json`. At the publish
step it goes into the CMS's own library: the WordPress media library, or the
site's assets folder for a git-based site. The composer never hosts a file
anywhere else.

## Contents

- While composing
- Links that already work
- Low-res preview copies
- The publish step: say where, then ask
- WordPress
- Git-based sites (Astro)
- Audio and video
- Recording the result
- Failure modes

## While composing

When the author attaches a file:

1. Copy it into `media/` beside `content.json`. Keep its file name. Do not
   overwrite a different file of the same name without asking.
2. Make a low-res preview copy (see below).
3. Point the block at the local file, with a path relative to `content.json`:

   ```json
   { "op": "insert", "type": "image", "where": "above", "anchor": "b3",
     "fields": { "src": "media/photo.jpg", "alt": "Raised beds at sunrise" } }
   ```

No request reaches the CMS, and no question about a destination is needed yet.
Alt text is still required now. The preview shows the image straight away.

`validate-content.mjs --target wordpress` reports a local file as an error.
That is expected until the publish step has run.

## Links that already work

An image link that already works from the site, such as a CDN URL or a file
already in the media library, is the published URL. Record it as `src` and
leave it alone:

- Never upload it, and never rewrite it at publish.
- It needs no `mediaId`. WordPress accepts an image block without one.

A page opened in a browser loads such an image from its URL. A Claude artifact
cannot load remote images, so for the artifact preview save a low-res copy as
described next, named after the file in the link
(`https://cdn.example.com/img/beds.jpg` → `media/preview/beds.jpg`).

## Low-res preview copies

A Claude artifact only shows images that are part of the page, so every image
is inlined. Full-size photos make the page too large. For each image, save a
small copy in a `preview/` folder beside the file:

```text
media/photo.jpg            the file that will be published
media/preview/photo.jpg    the copy the preview shows
```

`render-preview.mjs` uses the copy whenever one exists (same name, any of
`.webp`, `.jpg`, `.jpeg` or `.png`).

**Width.** Use the template's content width: `contentWidth` in
`cms-template/template.json`, in pixels (`42rem` is 672). With no template,
use 1200. Never enlarge: if the image is already narrower, copy it unchanged.

On macOS:

```bash
sips -g pixelWidth media/photo.jpg
```

```bash
sips -Z 680 -s format jpeg -s formatOptions 70 media/photo.jpg --out media/preview/photo.jpg
```

`sips -Z` enlarges a smaller image, which is why the width is checked first.
Where ImageMagick is installed, one command does both (`>` means "only
shrink"):

```bash
magick media/photo.jpg -resize '680x>' -quality 70 media/preview/photo.jpg
```

Keep PNG for an image that needs transparency. With neither tool, copy the
full-size file into `media/preview/` and tell the author once that previews
will be heavier. Add no dependency.

**The preview copy is never published.** Blocks point at the file in `media/`,
never at `media/preview/`, and nothing in `media/preview/` is uploaded or
copied into the site.

## The publish step: say where, then ask

Uploading is outward-facing. When the author says publish, and before
`publishing-content` runs:

1. List every block whose media is still a local file.
2. Name each file, its size, and exactly where it will go
   ("`photo.jpg`, 10 KB, to the media library of `https://example.com`" or
   "to `src/assets/blog/` in this repo").
3. Wait for a clear yes. A yes covers the files named in that question, not
   later ones.
4. Upload or copy each one, and rewrite its block to what the CMS gave back.
5. Run `validate-content.mjs --target <target>`, then hand off.

If the author says no, stop. The post stays as it is and nothing was sent.

## WordPress

Auth, the base URL and the masked dry-run format come from the WordPress
connector guide in `publishing-content` (an application password sent as Basic
auth, with the env var names from `cms-publish.json`). Read the credentials
from the environment. Never print them.

Upload the raw bytes of the file in `media/`:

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
  body: await readFile('media/photo.jpg'),
});
if (res.status !== 201) throw new Error(`Upload failed: ${res.status}`);
const media = await res.json();
```

Before uploading, look for the file by name
(`GET {baseUrl}/media?search=photo`) and reuse an existing attachment rather
than creating a duplicate. Ask the author if the match is unclear.

## Git-based sites (Astro)

There is no upload. At the publish step, copy the file from `media/` into the
content type's assets folder and point the block at it with a path relative to
the post file.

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

- An audio **file** follows the same flow as an image: it stays in `media/`
  while composing, and at publish goes up with the WordPress `POST /media`
  request and its own content type (`audio/mpeg`), or is copied into the
  assets folder. Record `mediaId` and `src` on the audio block. It needs no
  preview copy.
- A video **link** (YouTube or Vimeo) needs no upload. It is a `video` block
  with a `url`.
- The first component set has no block for a self-hosted video file. Offer to
  upload it to YouTube or Vimeo outside this skill and use the link, or keep it
  for a later component.

## Recording the result

After each successful upload or copy, write the result into the block with one
edit:

```bash
node scripts/content-model.mjs apply content.json '{"op":"update","id":"b8","fields":{"src":"https://example.com/wp-content/uploads/2026/12/photo.jpg","mediaId":101,"width":640,"height":427}}'
```

Tell the author the block ID and the media ID. For a gallery, update the whole
`images` array with each item's `src` and `mediaId`.

Keep the file in `media/` and its preview copy. The preview never reads a file
outside the folder that holds `content.json`, so a published path such as
`../../assets/blog/photo.jpg` is shown from `media/preview/photo.jpg`. The preview matches the copy
to the uploaded URL by file name, so it goes on showing the image inside an
artifact. If WordPress renamed the upload (`photo-1.jpg`), rename the preview
copy to match.

## Failure modes

| What happens | Cause | Do |
| --- | --- | --- |
| `401` | Wrong or missing application password | Stop. Ask the author to check the env vars named in `cms-publish.json`. |
| `401` with correct credentials, on an `http://` site | WordPress only accepts application passwords over HTTPS, or when the site's environment type is `local` | Use the site's `https://` address. For a local test site, set `WP_ENVIRONMENT_TYPE` to `local`. |
| `403` | The user cannot upload files | Stop. The account needs the author role or higher. |
| `413` | File larger than the site allows | Say the limit if the response gives it; offer to resize. |
| `500` with "not allowed to upload this file type" | Blocked file type | Convert the file (for example HEIC to JPEG) and ask again. |
| One upload of several fails | Any of the above | Keep the blocks already rewritten, leave the rest local, and say which file failed. Do not hand off to `publishing-content`. |
| The artifact shows an empty image | No preview copy, or it is named differently from the file | Save the copy as `media/preview/<same name>`. |
