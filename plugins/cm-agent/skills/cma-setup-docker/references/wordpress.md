# Local WordPress

## Contents

- Images
- Keys written to `.env.local`
- Checked facts
- Changing the port
- Known failure modes

## Images

All Docker Official Images, pinned to a major tag in
`assets/wordpress/compose.yaml`:

| Service | Image | Role |
|---------|-------|------|
| `db` | `mariadb:11` | Database, on the named volume `db` |
| `wordpress` | `wordpress:6` | Apache and PHP, on the named volume `html` |
| `cli` | `wordpress:cli-2` | One-shot wp-cli runner (Compose profile `cli`) |

The Compose project is `cm-agent-wordpress`. The only published port is
`127.0.0.1:${WP_PORT:-8080}:80`. `cli` runs as user `33:33` because the Alpine
`wordpress:cli` image's `www-data` is uid 82 while the Debian `wordpress` image
owns its files as uid 33.

## Keys written to `.env.local`

| Key | Value |
|-----|-------|
| `WP_URL` | Site root, `http://localhost:<port>`, as the connector expects |
| `WP_USER` | `admin` |
| `WP_APP_PASSWORD` | Application password named `cm-agent`, made by `wp user application-password create --porcelain` |
| `WP_PORT` | The port used |
| `WP_DB_PASSWORD` | `openssl rand -hex 24` |
| `WP_ADMIN_PASSWORD` | `openssl rand -hex 24` |

On a second run the script keeps `WP_APP_PASSWORD` when
`GET /wp-json/wp/v2/users/me` still returns 200 with it, and creates a new one
otherwise.

## Checked facts

- Application passwords need HTTPS or a `local` environment type:
  `wp_is_application_passwords_supported()` returns
  `is_ssl() || 'local' === wp_get_environment_type()`.
  Source: <https://developer.wordpress.org/reference/functions/wp_is_application_passwords_supported/>
- `wp_get_environment_type()` reads the `WP_ENVIRONMENT_TYPE` environment
  variable with `getenv()`, and a constant of the same name overrides it.
  Allowed values are `local`, `development`, `staging` and `production`.
  Source: <https://developer.wordpress.org/reference/functions/wp_get_environment_type/>
  The Compose file sets `WP_ENVIRONMENT_TYPE: local` on the `wordpress`
  and `cli` services.
- Pretty permalinks (`/%postname%/`) are set with `wp rewrite structure`, so
  `/wp-json/` resolves. The image ships a default `.htaccess`, so no rewrite
  flush is needed.

## Changing the port

Set `WP_PORT` for the run: `WP_PORT=8081 bash <skill-dir>/assets/wordpress/bootstrap.sh`.
The script stores it in `.env.local`, and later runs reuse it. WordPress
stores its URL at install, so changing the port of an installed site needs a
teardown first.

## Known failure modes

| Symptom | Cause |
|---------|-------|
| `Port <n> is in use` | Another process holds the port. Pick another `WP_PORT`. |
| 401 from `users/me` | The application password belongs to an older instance. Run the bootstrap again; it makes a new one when the stored one fails. |
| Links point at the old port | `WP_PORT` changed after install. Tear down and set up again. |
| `set in .env.local` error from Compose | A Compose command ran without `--env-file .env.local`. |