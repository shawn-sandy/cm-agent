#!/usr/bin/env bash
# Starts the local WordPress and writes its credential to .env.local.
# Run from the user's project root. Never prints a secret value.
set -euo pipefail

compose_file="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/compose.yaml"
env_file="${ENV_FILE:-.env.local}"

get_key() {
  [ -f "$env_file" ] || return 0
  grep -E "^$1=" "$env_file" | tail -n 1 | cut -d= -f2- || true
}

# Replace KEY in place or append it; the value travels by environment, not argv.
set_key() {
  local tmp="$env_file.tmp"
  touch "$env_file"
  (umask 077 && : > "$tmp")
  K="$1" V="$2" awk 'BEGIN { k = ENVIRON["K"]; v = ENVIRON["V"] }
    index($0, k "=") == 1 { if (!f) print k "=" v; f = 1; next }
    { print }
    END { if (!f) print k "=" v }' "$env_file" > "$tmp"
  mv "$tmp" "$env_file"
  chmod 600 "$env_file"
}

dc() {
  docker compose -p cm-agent-wordpress -f "$compose_file" --env-file "$env_file" "$@"
}

port="${WP_PORT:-$(get_key WP_PORT)}"
port="${port:-8080}"

# The port must be free, unless it is this project already holding it.
if ! { [ -f "$env_file" ] && [ -n "$(dc ps -q wordpress 2>/dev/null)" ]; }; then
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is in use. Set WP_PORT to a free port and run again." >&2
    exit 1
  fi
fi

if [ -f .gitignore ] || git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  # A last line with no newline would swallow the first entry appended.
  if [ -s .gitignore ] && [ -n "$(tail -c 1 .gitignore)" ]; then echo >> .gitignore; fi
  for entry in .env.local .cm-agent/; do
    grep -qxF "$entry" .gitignore 2>/dev/null || echo "$entry" >> .gitignore
  done
fi

url="http://localhost:$port"
set_key WP_PORT "$port"
set_key WP_URL "$url"
set_key WP_USER admin
for k in WP_DB_PASSWORD WP_ADMIN_PASSWORD; do
  [ -n "$(get_key "$k")" ] || set_key "$k" "$(openssl rand -hex 24)"
done

dc up -d --wait

# Secrets reach wp-cli through the container environment, never argv.
# shellcheck disable=SC2016 # expanded inside the container, on purpose
dc run --rm -T cli sh -c '
  set -e
  # Install with a random throwaway password, then set the real one from the
  # environment on every run: wp-cli would otherwise need it in argv.
  wp core is-installed 2>/dev/null || wp core install --url="$0" \
    --title="cm-agent local" --admin_user=admin \
    --admin_password="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d " \n")" \
    --admin_email=admin@example.com --skip-email
  wp eval "wp_set_password(getenv(\"WP_ADMIN_PASSWORD\"), 1);"
  wp rewrite structure "/%postname%/" --quiet
' "$url"

# Keep a working credential; otherwise make a new one.
app_password="$(get_key WP_APP_PASSWORD)"
status=000
if [ -n "$app_password" ]; then
  status="$(curl -s -o /dev/null -w '%{http_code}' -K - <<EOF
url = "$url/wp-json/wp/v2/users/me"
user = "admin:$app_password"
EOF
)" || true
fi
if [ "$status" != 200 ]; then
  app_password="$(dc run --rm -T cli wp user application-password create \
    admin cm-agent --porcelain)"
  set_key WP_APP_PASSWORD "$app_password"
fi

echo "WordPress is ready at $url; wrote WP_URL, WP_USER, WP_APP_PASSWORD," \
  "WP_PORT, WP_DB_PASSWORD and WP_ADMIN_PASSWORD to $env_file."
