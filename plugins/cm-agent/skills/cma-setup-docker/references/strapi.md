# Local Strapi in Docker

## Contents

- Versions
- What bootstrap.sh does
- Keys in .env.local
- Adaptations to the documented Dockerfile
- Port and project folder
- Checked facts
- Known failure modes

## Versions

| Part | Version |
|------|---------|
| Strapi | 5, from `create-strapi@5` (latest 5.x at run time, 5.67.0 on 2026-12-20; see `.cm-agent/strapi/package.json`) |
| Node | `node:22-alpine`, the base in Strapi's Dockerfile; also runs `create-strapi` |
| Database | SQLite, file `.tmp/data.db` on the named volume `data` |
| Image | `cm-agent-strapi:local`, built locally; no third-party image |

## What bootstrap.sh does

Run from the project root: `bash <skill-dir>/assets/strapi/bootstrap.sh`.

1. Refuses to start when the port is taken by anything but this instance.
2. Adds `.env.local` and `.cm-agent/` to `.gitignore` when the folder has a
   `.gitignore` or is inside a git work tree (a worktree or submodule counts).
3. If `.cm-agent/strapi/` has no `package.json`, runs `create-strapi` in the
   `node` image with `.cm-agent/` mounted: `--non-interactive --js --use-npm
   --no-install --no-git-init --no-example --skip-db`, then
   `npm install --package-lock-only` for the lock file `npm ci` needs.
4. Copies the `post` collection type (`assets/strapi/post/`) to
   `src/api/post/` when it is missing: `title`, `slug` (uid of `title`),
   `excerpt`, `content` (blocks), `cover` (single image), Draft and Publish
   on. `categories` and `tags` are left out.
5. Fills any missing Strapi secret (`APP_KEYS`, `API_TOKEN_SALT`,
   `ADMIN_JWT_SECRET`, `TRANSFER_TOKEN_SALT`, `JWT_SECRET`,
   `ENCRYPTION_KEY`) in `.cm-agent/strapi/.env` with `openssl rand`.
   `create-strapi` usually writes them already. Compose reads that file as a
   second `--env-file`; it is excluded from the image.
6. Builds the image, writes `.env.local`, runs `compose up --wait`.
7. Keeps `STRAPI_API_TOKEN` if it still returns 200 on
   `GET /api/posts?status=draft`. Otherwise registers the first admin
   (`POST /admin/register-admin`) or logs in (`POST /admin/login`), then
   creates a full-access token with no expiry (`POST /admin/api-tokens`,
   `lifespan: null`). Secrets go to curl on stdin, never as arguments.

## Keys in .env.local

`STRAPI_URL` (`http://localhost:<port>`), `STRAPI_API_TOKEN`, `STRAPI_PORT`,
`STRAPI_ADMIN_EMAIL` (`admin@cm-agent.localhost`), `STRAPI_ADMIN_PASSWORD`.
`ENV_FILE` changes the file's path. Mode 600; existing keys are replaced in
place and other lines kept.

## Adaptations to the documented Dockerfile

Source: the development Dockerfile at
https://docs.strapi.io/cms/installation/docker (checked 2026-12-20). Changed:

- `RUN mkdir -p .tmp public/uploads` before the `chown`, so the named volumes
  mounted there start owned by `node`.
- The docs' `.dockerignore` ships as `Dockerfile.dockerignore` beside the
  Dockerfile (BuildKit reads it), so nothing is written into the project.
- The docs' Compose file is not used: it bind-mounts the source and `.env`
  and publishes `1337:1337` on all interfaces. `compose.yaml` here runs the
  built image, publishes `127.0.0.1` only, uses two named volumes (`data`,
  `uploads`) and adds a healthcheck on `/_health`.
- SQLite, not the docs' PostgreSQL: `DATABASE_CLIENT=sqlite`,
  `DATABASE_FILENAME=.tmp/data.db`.

## Port and project folder

Default 1337; override per run with `STRAPI_PORT=1338 bash …`. Later runs reuse
the port saved in `.env.local`. The project lives in `.cm-agent/strapi/` and
survives `down -v`; delete it (and the image) only on the user's yes.

## Checked facts

- Dockerfile, `.dockerignore`, Node 22:
  https://docs.strapi.io/cms/installation/docker
- `create-strapi` flags (`--non-interactive`, `--no-install`, `--skip-db`):
  https://docs.strapi.io/cms/installation/cli, and `--help` of
  `create-strapi@5`.
- `?status=draft`, Bearer tokens: https://docs.strapi.io/cms/api/rest/status
  and https://docs.strapi.io/cms/features/api-tokens
- The admin routes `/admin/init`, `/admin/register-admin`, `/admin/login`
  and `/admin/api-tokens` are the ones the admin panel calls; they are not on
  a docs page and were confirmed on a live run.

## Known failure modes

| Symptom | Cause |
|---------|-------|
| `Port … is in use` | Another process holds it. Use another `STRAPI_PORT`. |
| `up --wait` times out | The first start builds the admin panel; check `docker compose -p cm-agent-strapi logs strapi`. |
| `Could not log in or register as the Strapi admin` | `STRAPI_ADMIN_PASSWORD` no longer matches the database. Tear down with `down -v` and run again. |
| `npm ci` fails in the build | `package-lock.json` is out of step with `package.json`; delete the lock and rerun. |
| 401 with the token | `API_TOKEN_SALT` changed, or the volume was removed; rerun bootstrap for a new token. |
