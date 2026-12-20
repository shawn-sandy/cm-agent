---
status: approved
type: feature
created: 2026-12-20
---

# Implementation brief: periodic read-only CMS sync

**Goal:** Read what a target CMS accepts and how its content looks once, at
setup, then again about monthly or on request, and save it beside
`cms-publish.json`. Every post then composes offline from that saved copy, so
the author never waits on, or depends on, the CMS until publish.

**Scope:**

1. A new skill, `syncing-cms`, separate from `detecting-cms`. Detection answers
   "which CMS" from local files and needs no network. Sync reads the live
   system with credentials, on a schedule. Different trigger, different risk,
   so a different skill. `detecting-cms` and `composing-content` point to it.
2. One stored file, `cms-sync.json`, at the target project's root next to
   `cms-publish.json`, with this shape:

   ```json
   {
     "syncedAt": "2026-12-20",
     "maxAgeDays": 30,
     "cms": "wordpress",
     "source": "https://example.com",
     "fingerprint": { "theme": "twentytwentyfive@1.2", "schemaHash": null },
     "contentTypes": [{ "name": "posts", "fields": [] }],
     "capabilities": { "paragraph": "native", "pull-quote": "native", "embed": "fallback-link" },
     "styles": { "source": "/wp/v2/global-styles/themes/twentytwentyfive", "tokens": {} }
   }
   ```

   `contentTypes` uses the `cms-publish.json` field shape, so the two can be
   diffed. `capabilities` keys are the composer's component names; values are
   `native`, `fallback-<how>` or `unsupported`. `styles.tokens` holds only the
   content-area values (palette, font families and sizes, spacing, block
   element styles), never header, footer or navigation.
3. What is read per target:
   - **WordPress:** `/wp/v2/types?context=edit` for the post types and their
     `supports` and `taxonomies` flags. That endpoint lists types, not
     fields: as in the connector guide, fields come from the core Posts
     create arguments filtered by those flags, and a custom type's field list
     is confirmed with the user before it is saved. Then `/wp/v2/block-types` (registered blocks,
     for the capability table), the active theme from `/wp/v2/themes?status=active`,
     and its `theme.json` via `/wp/v2/global-styles/themes/<stylesheet>` plus
     the user's saved global styles.
   - **Astro:** no network. The schema from `src/content.config.ts` (per
     `static-schemas.md`), MDX components the site exposes for the capability
     table, and content-area tokens from the site's own stylesheet or token
     file. `schemaHash` is a hash of the schema file, so a schema change is
     caught at once. A stylesheet or MDX component change does not alter the
     hash, so saved styles and capabilities can stay stale until the
     date-based check.
   - **Noted, not built now:** Strapi (`content-type-builder` endpoint),
     Drupal (JSON:API resource listing), Contentful (`content_types`,
     locales) and Hugo (archetypes). Each gets fields and capabilities from
     its connector guide; none has a styles source, so `styles` stays empty.
4. Connection set up once: sync reuses the env var names in
   `cms-publish.json` `auth.envVars`. It never stores a value. Setup tells the
   user how to make the narrowest credential that can read these endpoints.
5. Refresh and staleness: sync runs at setup, when the author asks, or when
   the composer finds the copy stale. At compose start the agent compares
   `syncedAt` with today. Older than `maxAgeDays` (default 30), or a changed `schemaHash`, it says so
   once and offers a refresh, then carries on with the saved copy if declined.

**Constraints:**

- Strictly read-only: GET requests and local file reads only. No POST, PUT,
  PATCH or DELETE, ever, including "harmless" ones.
- Never blocks the author. A failed or skipped sync leaves the old copy in
  place and says so.
- Publish keeps its own final live check against the CMS, covering content
  types and fields. It does not compare theme styles or block capabilities,
  so a stale copy can still send a block the site no longer supports. When
  the copy is stale, publish says so and asks the author to refresh or review
  it before going ahead.
- Zero-dependency Node 18+ for any script; no secret in any written file.
- Non-goals: per-post sync, background scheduling or cron, writing
  `cms-publish.json` (sync reports drift; `writing-publish-specs` fixes it),
  building the style template itself (the composer does that from `styles`).

**Acceptance criteria:**

1. Against the local WordPress in Docker, a sync writes a `cms-sync.json` that
   passes a bundled validator, lists `posts` and `pages`, marks the core
   paragraph, image and quote blocks `native`, and carries the theme's
   palette.
2. Against `tests/fixtures/astro-v5/`, sync runs with no network and its field
   list matches the one `detecting-cms` reports.
3. A request log for the WordPress run shows only GET requests.
4. With `syncedAt` set 31 days back, composing shows one staleness notice and
   still renders the preview; at 29 days it shows none. With `maxAgeDays: 7`, an 8-day-old copy shows
   the notice. Editing the Astro
   schema file triggers the notice the same way.
5. With the CMS unreachable, sync exits non-zero, leaves the previous file
   byte-for-byte unchanged, and composing still works.
6. `claude plugin validate . --strict` and every self-test pass; the plugin
   takes a minor bump with a `CHANGELOG.md` entry.

**Delivery:** One PR with the new skill, its validator and self-test, the
fixture runs above as evidence, and the version bump. Endpoint paths and the
WordPress permissions each one needs are checked against the WordPress
handbook before the skill is written; any that differ are fixed in the skill,
not assumed.

## Open questions

1. **How is the link to the CMS set up?** Default: reuse the env vars already
   in `cms-publish.json`. Alternative: a separate, read-only credential just
   for sync (a Strapi read-only token, a WordPress user with the lowest role
   that can read block types and global styles). Safer, but one more thing to
   set up.
2. **What should trigger an early sync?** Default: a changed Astro schema
   hash (free, local), and a theme or post-type mismatch found by publish's
   live check, which then offers a sync. Should a WordPress theme change also
   be checked at compose start, at the cost of one network call per post?
3. **Is 30 days the right window?** Default: 30, with a `maxAgeDays` key in
   `cms-sync.json` to override.
4. **Commit `cms-sync.json` or ignore it?** Default: commit it. It holds no
   secrets, and a shared copy means teammates compose from the same snapshot.
5. **Skill name:** `syncing-cms`, matching the verb-ing names of the others?

**Approval:** Approved as written on 2026-12-20. Open questions take their
defaults.
