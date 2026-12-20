#!/usr/bin/env bash
# Starts a local Strapi 5 in Docker and writes STRAPI_URL and
# STRAPI_API_TOKEN to .env.local. Run from the project root:
#   bash <skill>/assets/strapi/bootstrap.sh
# Needs docker (Compose v2), bash, openssl and curl. Never prints a secret.
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-.env.local}"
PROJ=".cm-agent/strapi"
IMAGE="cm-agent-strapi:local"
NODE_IMAGE="node:22-alpine"

get_key() { # prints the value of key $1 from $ENV_FILE, or nothing
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}

set_key() { # replaces or appends key $1 with value $2, keeping other lines
  touch "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  K="$1" V="$2" awk -F= '
    $1 == ENVIRON["K"] { if (!done) print ENVIRON["K"] "=" ENVIRON["V"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["K"] "=" ENVIRON["V"] }
  ' "$ENV_FILE" > "$ENV_FILE.tmp"
  chmod 600 "$ENV_FILE.tmp"
  mv "$ENV_FILE.tmp" "$ENV_FILE"
}

json_field() { # prints the first string value of key $1 in the JSON on stdin
  sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -n 1
}

PORT="${STRAPI_PORT:-$(get_key STRAPI_PORT)}"
PORT="${PORT:-1337}"
URL="http://localhost:$PORT"
export STRAPI_PORT="$PORT"
compose() {
  docker compose -p cm-agent-strapi -f "$HERE/compose.yaml" \
    --env-file "$ENV_FILE" --env-file "$PROJ/.env" "$@"
}

# 1. The port must be free, unless our own instance already holds it.
running=""
if [ -f "$ENV_FILE" ] && [ -f "$PROJ/.env" ]; then
  running="$(compose ps --status running -q strapi 2>/dev/null || true)"
fi
if [ -z "$running" ] && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "Port $PORT is in use. Set STRAPI_PORT to a free port and run again." >&2
  exit 1
fi

# 2. Ignore the secrets file and the project folder in git.
if [ -f .gitignore ] || git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  # A last line with no newline would swallow the first entry appended.
  if [ -s .gitignore ] && [ -n "$(tail -c 1 .gitignore)" ]; then echo >> .gitignore; fi
  for entry in .env.local .cm-agent/; do
    grep -qxF "$entry" .gitignore 2>/dev/null || printf '%s\n' "$entry" >> .gitignore
  done
fi

# 3. Create the Strapi project once, inside the official node image.
if [ ! -f "$PROJ/package.json" ]; then
  echo "Creating a Strapi 5 project in $PROJ (downloads npm packages)..."
  mkdir -p .cm-agent
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$PWD/.cm-agent:/work" -w /work "$NODE_IMAGE" sh -c '
      npx -y create-strapi@5 strapi --non-interactive --js --use-npm \
        --no-install --no-git-init --no-example --skip-db &&
      cd strapi && npm install --package-lock-only --ignore-scripts --no-audit --no-fund'
fi
[ -d "$PROJ/src/api/post" ] || cp -R "$HERE/post" "$PROJ/src/api/post"

# Strapi's own secrets live in the project's .env; fill any that are missing.
touch "$PROJ/.env"
chmod 600 "$PROJ/.env"
for k in APP_KEYS API_TOKEN_SALT ADMIN_JWT_SECRET TRANSFER_TOKEN_SALT JWT_SECRET ENCRYPTION_KEY; do
  if ! grep -q "^$k=." "$PROJ/.env"; then
    v="$(openssl rand -hex 16)"
    [ "$k" = APP_KEYS ] && v="$v,$(openssl rand -hex 16)"
    ENV_FILE="$PROJ/.env" set_key "$k" "$v"
  fi
done

# 4. Build the image from Strapi's documented Dockerfile.
echo "Building $IMAGE..."
# BuildKit reads Dockerfile.dockerignore, which keeps .env out of the image.
DOCKER_BUILDKIT=1 docker build -q -t "$IMAGE" -f "$HERE/Dockerfile" "$PROJ" > /dev/null

# 5. Write .env.local, creating any missing admin secret.
email="$(get_key STRAPI_ADMIN_EMAIL)"
password="$(get_key STRAPI_ADMIN_PASSWORD)"
[ -n "$email" ] || email="admin@cm-agent.localhost"
[ -n "$password" ] || password="Aa1$(openssl rand -hex 16)"
set_key STRAPI_PORT "$PORT"
set_key STRAPI_URL "$URL"
set_key STRAPI_ADMIN_EMAIL "$email"
set_key STRAPI_ADMIN_PASSWORD "$password"

# 6. Start it and wait until healthy (the first start builds the admin panel).
echo "Starting Strapi on $URL (first start takes a few minutes)..."
compose up -d --wait --wait-timeout 900 > /dev/null

# 7. Keep a token that still works.
token="$(get_key STRAPI_API_TOKEN)"
if [ -n "$token" ]; then
  status="$(printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -s -o /dev/null -w '%{http_code}' --config - "$URL/api/posts?status=draft")"
  if [ "$status" = 200 ]; then
    echo "Strapi is running at $URL; $ENV_FILE has STRAPI_URL, STRAPI_API_TOKEN, STRAPI_PORT, STRAPI_ADMIN_EMAIL, STRAPI_ADMIN_PASSWORD."
    exit 0
  fi
fi

# 8. Register the first admin, or log in as it, then create a full-access token.
creds="$(printf '{"email":"%s","password":"%s"}' "$email" "$password")"
if curl -sf "$URL/admin/init" | grep -q '"hasAdmin":true'; then
  path=login body="$creds"
else
  path=register-admin
  body="$(printf '{"firstname":"Admin","lastname":"Local","email":"%s","password":"%s"}' "$email" "$password")"
fi
jwt="$(printf '%s' "$body" | curl -sf -H 'Content-Type: application/json' \
  --data @- "$URL/admin/$path" | json_field token)"
if [ -z "$jwt" ]; then
  echo "Could not log in or register as the Strapi admin in $ENV_FILE." >&2
  exit 1
fi

token="$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\ndata = "{\\"name\\":\\"cm-agent %s\\",\\"description\\":\\"cma-setup-docker\\",\\"type\\":\\"full-access\\",\\"lifespan\\":null}"\n' "$jwt" "$(date +%s)" |
  curl -sf --config - "$URL/admin/api-tokens" | json_field accessKey)"
if [ -z "$token" ]; then
  echo "Could not create a Strapi API token." >&2
  exit 1
fi
set_key STRAPI_API_TOKEN "$token"

echo "Strapi is running at $URL; $ENV_FILE has STRAPI_URL, STRAPI_API_TOKEN, STRAPI_PORT, STRAPI_ADMIN_EMAIL, STRAPI_ADMIN_PASSWORD."
