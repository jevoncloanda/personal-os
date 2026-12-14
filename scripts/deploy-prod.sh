#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER_DIR="$REPO_ROOT/server"
ENV_FILE="${POROS_ENV_FILE:-$SERVER_DIR/.env.deploy}"
COMPOSE_BASE="$SERVER_DIR/compose.deploy.yaml"
COMPOSE_GCAL="$SERVER_DIR/compose.google-calendar.yaml"
CADDY_REL="server/deploy/poros-cloudflare.Caddyfile"
CADDY_INSTALLER="$SERVER_DIR/deploy/install-caddy.sh"
LOCK_FILE="/tmp/poros-deploy.lock"

log() {
  printf '[deploy-prod] %s\n' "$*"
}

die() {
  printf '[deploy-prod] ERROR: %s\n' "$*" >&2
  exit 1
}

read_env_value() {
  local key="$1"
  local file="$2"
  local line value=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    if [[ "$line" == "${key}="* ]]; then
      value="${line#*=}"
    fi
  done < "$file"
  # Strip matching single or double surrounding quotes if present.
  if [[ ${#value} -ge 2 ]]; then
    if [[ "${value:0:1}" == '"' && "${value: -1}" == '"' ]] ||
       [[ "${value:0:1}" == "'" && "${value: -1}" == "'" ]]; then
      value="${value:1:${#value}-2}"
    fi
  fi
  printf '%s' "$value"
}

compose_base() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_BASE" "$@"
}

compose_prod() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_BASE" -f "$COMPOSE_GCAL" "$@"
}

main() {
  # 1. Concurrency lock
  command -v flock >/dev/null 2>&1 || die "flock is required"
  command -v git >/dev/null 2>&1 || die "git is required"
  command -v docker >/dev/null 2>&1 || die "docker is required"

  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    die "Another deployment is already in progress ($LOCK_FILE)"
  fi

  # 2. Preflight checks (before mutating git checkout or running containers)
  [[ -f "$ENV_FILE" && -r "$ENV_FILE" ]] || die "Missing readable deployment env file: $ENV_FILE"
  [[ -f "$COMPOSE_BASE" ]] || die "Missing Compose file: $COMPOSE_BASE"
  [[ -f "$COMPOSE_GCAL" ]] || die "Missing Google Calendar Compose override: $COMPOSE_GCAL"

  local required_vars=(
    PROD_IMAGE
    POROS_SECRETS_DIR
    PROD_PUBLIC_API_ORIGIN
    PROD_PROXY_SUBNET
    PROD_API_IP
    PROD_TRUSTED_PROXY_IP
    GOOGLE_CLIENT_ID
    GOOGLE_REDIRECT_URI
  )

  local missing_vars=() var val
  for var in "${required_vars[@]}"; do
    val="$(read_env_value "$var" "$ENV_FILE")"
    if [[ -z "$val" ]]; then
      missing_vars+=("$var")
    fi
  done
  if (( ${#missing_vars[@]} > 0 )); then
    die "Missing required variables in $ENV_FILE: ${missing_vars[*]}"
  fi

  local secrets_dir
  secrets_dir="$(read_env_value POROS_SECRETS_DIR "$ENV_FILE")"
  [[ -d "$secrets_dir" ]] || die "POROS_SECRETS_DIR does not exist: $secrets_dir"

  local required_secrets=(
    postgres-admin
    prod-api-db
    prod-migrate-db
    prod-signing
    prod-calendar
    prod-google-client-secret
    prod-google-token-key
  )

  local missing_secrets=() secret secret_path
  for secret in "${required_secrets[@]}"; do
    secret_path="$secrets_dir/$secret"
    if [[ ! -f "$secret_path" || ! -s "$secret_path" ]]; then
      missing_secrets+=("$secret_path")
    fi
  done
  if (( ${#missing_secrets[@]} > 0 )); then
    die "Missing or empty required secret files: ${missing_secrets[*]}"
  fi

  log "Preflight checks passed."

  # 3. Update checkout & build production image
  local prev_sha new_sha
  prev_sha="$(git -C "$REPO_ROOT" rev-parse HEAD)"
  log "Updating repository from origin/main (current: ${prev_sha:0:12})..."
  git -C "$REPO_ROOT" fetch origin main
  git -C "$REPO_ROOT" reset --hard origin/main
  new_sha="$(git -C "$REPO_ROOT" rev-parse HEAD)"
  log "Checked out ${new_sha:0:12}."

  log "Building production Docker image..."
  compose_prod build api-prod migrate-prod

  # 4. Ensure PostgreSQL is healthy and run migrations first
  log "Ensuring PostgreSQL is running and healthy..."
  compose_base up -d --wait postgres

  log "Running database migrations..."
  compose_base run --rm --no-deps -T migrate-prod

  # 5. Healthcheck-gated API restart
  log "Restarting api-prod and waiting for /v1/ready healthcheck..."
  compose_prod up -d --wait api-prod

  # 6. Conditional Caddy validation & reload
  if [[ "$prev_sha" != "$new_sha" ]] &&
     git -C "$REPO_ROOT" diff --name-only "$prev_sha" HEAD -- "$CADDY_REL" | grep -qx "$CADDY_REL"; then
    log "$CADDY_REL changed; validating and reloading Caddy..."
    local prev_caddy=""
    cleanup_caddy() {
      [[ -n "${prev_caddy:-}" ]] && rm -f -- "$prev_caddy"
    }
    trap cleanup_caddy EXIT

    local install_args=("$REPO_ROOT/$CADDY_REL")
    if git -C "$REPO_ROOT" cat-file -e "$prev_sha:$CADDY_REL" 2>/dev/null; then
      prev_caddy="$(mktemp)"
      git -C "$REPO_ROOT" show "$prev_sha:$CADDY_REL" > "$prev_caddy"
      install_args+=("$prev_caddy")
    fi

    if [[ "$(id -u)" -eq 0 ]]; then
      /bin/sh "$CADDY_INSTALLER" "${install_args[@]}"
    else
      sudo -n /bin/sh "$CADDY_INSTALLER" "${install_args[@]}" ||
        die "Caddyfile changed, but non-interactive sudo failed for $CADDY_INSTALLER. Apply Caddy update manually or grant passwordless sudo for install-caddy.sh."
    fi
    cleanup_caddy
    trap - EXIT
  else
    log "$CADDY_REL unchanged; skipping Caddy reload."
  fi

  # 7. Cleanup dangling images
  log "Pruning dangling Docker images..."
  docker image prune -f

  log "Deployment of ${new_sha:0:12} completed successfully."
}

main "$@"
