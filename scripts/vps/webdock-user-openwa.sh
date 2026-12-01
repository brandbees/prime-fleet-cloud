#!/usr/bin/env bash
# Webdock first-boot user script (runs as root via /root/auto-deploy-script).
# Installs Docker + OpenWA. Writes a small result file for the panel to fetch
# via authenticated Webdock pull-file API (no SSH).
#
# Idempotent: if OpenWA healthy + key present, refreshes the result file and exits 0.
set -euo pipefail

RESULT_FILE="${PF_OPENWA_RESULT_FILE:-/root/primefleet-openwa.env}"
INSTALL_DIR="${OPENWA_INSTALL_DIR:-/opt/primefleet/openwa}"
COMPOSE_NAME="docker-compose.openwa.yml"
PUBLIC_PORT="${OPENWA_PORT:-2785}"
IMAGE="${OPENWA_IMAGE:-ghcr.io/rmyndharis/openwa:latest}"
# Pinned raw assets (override via env on the account script if needed)
COMPOSE_URL="${OPENWA_COMPOSE_URL:-https://raw.githubusercontent.com/brandbees/prime-fleet-cloud/main/scripts/vps/docker-compose.openwa.yml}"

log() { printf '[pf-webdock-openwa] %s\n' "$*"; }
die() {
  printf '[pf-webdock-openwa] ERROR: %s\n' "$*" >&2
  write_result "error" "" "$*"
  exit 1
}

write_result() {
  local status="$1"
  local key="${2:-}"
  local err="${3:-}"
  umask 077
  {
    printf 'STATUS=%s\n' "$status"
    printf 'OPENWA_PORT=%s\n' "$PUBLIC_PORT"
    printf 'OPENWA_BASE_URL=http://127.0.0.1:%s\n' "$PUBLIC_PORT"
    if [[ -n "$key" ]]; then
      printf 'OPENWA_API_KEY=%s\n' "$key"
    fi
    if [[ -n "$err" ]]; then
      printf 'ERROR=%s\n' "$(printf '%s' "$err" | tr '\n' ' ' | cut -c1-400)"
    fi
    printf 'UPDATED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >"$RESULT_FILE"
  chmod 600 "$RESULT_FILE" || true
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || return 1
}

install_docker() {
  if need_cmd docker && docker compose version >/dev/null 2>&1; then
    log "docker already present"
    return 0
  fi
  log "installing docker..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y --no-install-recommends ca-certificates curl gnupg
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker || true
  need_cmd docker || die "docker install failed"
  docker compose version >/dev/null 2>&1 || die "docker compose plugin missing after install"
}

read_api_key() {
  local key=""
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'openwa-api'; then
    key="$(docker exec -u 0 openwa-api sh -c 'tr -d "\r\n" </app/data/.api-key' 2>/dev/null || true)"
  fi
  if [[ -z "$key" && -r "${INSTALL_DIR}/.api-key.host" ]]; then
    key="$(tr -d '\r\n' <"${INSTALL_DIR}/.api-key.host" 2>/dev/null || true)"
  fi
  if [[ -z "$key" && -r "${INSTALL_DIR}/data/.api-key" ]]; then
    key="$(tr -d '\r\n' <"${INSTALL_DIR}/data/.api-key" 2>/dev/null || true)"
  fi
  printf '%s' "$key"
}

wait_health() {
  local url="http://127.0.0.1:${PUBLIC_PORT}/api/health"
  local i
  for i in $(seq 1 90); do
    if curl -fsS -m 3 "$url" >/dev/null 2>&1; then
      log "health OK"
      return 0
    fi
    sleep 2
  done
  return 1
}

already_healthy() {
  curl -fsS -m 3 "http://127.0.0.1:${PUBLIC_PORT}/api/health" >/dev/null 2>&1 || return 1
  local key
  key="$(read_api_key || true)"
  [[ -n "${key}" ]]
}

main() {
  write_result "starting" "" ""
  need_cmd curl || {
    apt-get update -y
    apt-get install -y --no-install-recommends curl ca-certificates
  }
  install_docker

  if already_healthy; then
    KEY="$(read_api_key)"
    printf '%s\n' "$KEY" >"${INSTALL_DIR}/.api-key.host"
    chmod 600 "${INSTALL_DIR}/.api-key.host" || true
    write_result "ok" "$KEY" ""
    log "already running — result refreshed"
    exit 0
  fi

  mkdir -p "$INSTALL_DIR/data"
  cd "$INSTALL_DIR"
  log "fetch compose from ${COMPOSE_URL}"
  curl -fsSL -o "$COMPOSE_NAME" "$COMPOSE_URL" || die "compose download failed"

  log "pull ${IMAGE}"
  docker pull "$IMAGE" || die "image pull failed"

  log "compose up"
  docker compose -f "$COMPOSE_NAME" up -d || die "compose up failed"

  wait_health || die "OpenWA health timed out"

  KEY=""
  local i
  for i in $(seq 1 45); do
    KEY="$(read_api_key || true)"
    [[ -n "$KEY" ]] && break
    sleep 2
  done
  [[ -n "$KEY" ]] || die "API key not found after start"

  printf '%s\n' "$KEY" >"${INSTALL_DIR}/.api-key.host"
  chmod 600 "${INSTALL_DIR}/.api-key.host" || true
  write_result "ok" "$KEY" ""
  log "bootstrap complete"
}

main "$@"
