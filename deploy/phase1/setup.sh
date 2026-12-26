#!/usr/bin/env bash
# Phase 1 setup helper. Run from deploy/phase1 on the server.
#   ./setup.sh          create .env from .env.example with fresh random secrets
#   ./setup.sh --check  list values still marked CHANGE_ME in .env and the selected config
set -euo pipefail
cd "$(dirname "$0")"

check() {
  local found=0
  local config
  config=$(grep -E '^LIBRECHAT_CONFIG=' .env 2>/dev/null | cut -d= -f2)
  config=${config:-librechat.yaml}
  if [ "$config" = "librechat.yaml" ] && ! grep -qE '^OPENROUTER_KEY=.+' .env 2>/dev/null; then
    echo ".env: OPENROUTER_KEY is empty, and the OpenRouter config is selected"
    found=1
  fi
  local keys='OPENAI_API|ANTHROPIC_API|GOOGLE|DEEPSEEK_API|QWEN_API|KIMI_API|MUSE_API|MINIMAX_API|AVALAI_API'
  if [ "$config" = "librechat.direct.yaml" ] && ! grep -qE "^($keys)_KEY=.+" .env 2>/dev/null; then
    echo ".env: no provider key is set, so librechat.direct.yaml has no model to offer"
    found=1
  fi
  for file in .env "$config"; do
    [ -f "$file" ] || continue
    local hits
    hits=$(grep -n 'CHANGE_ME' "$file" | grep -v '^[0-9]*:[[:space:]]*#' || true)
    if [ -n "$hits" ]; then
      echo "$hits" | sed "s|^|$file:|"
      found=1
    fi
  done
  if [ "$found" -eq 0 ]; then
    echo "No CHANGE_ME values left."
  else
    echo
    echo "Replace the values above before starting." >&2
    return 1
  fi
}

if [ "${1:-}" = "--check" ]; then
  check
  exit $?
fi

if [ -f .env ]; then
  echo ".env already exists; not overwriting it. Delete it first to regenerate secrets." >&2
  exit 1
fi

command -v openssl >/dev/null || { echo "openssl is required." >&2; exit 1; }

cp .env.example .env
chmod 600 .env

fill() {
  sed -i "s|^$1=$|$1=$2|" .env
}

fill CREDS_KEY "$(openssl rand -hex 32)"
fill CREDS_IV "$(openssl rand -hex 16)"
fill JWT_SECRET "$(openssl rand -hex 32)"
fill JWT_REFRESH_SECRET "$(openssl rand -hex 32)"
fill MEILI_MASTER_KEY "$(openssl rand -hex 32)"
fill POSTGRES_PASSWORD "$(openssl rand -hex 24)"

mkdir -p data/images data/uploads data/logs data/mongodb data/meilisearch

echo "Created .env with new secrets."
echo "Next: edit .env and librechat.yaml, then run ./setup.sh --check"
check || true
