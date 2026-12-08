#!/bin/sh
# Ejecutado por Cron Jobs de cPanel. La clave permanece en .env, fuera del
# comando de cron y fuera de la web pública.
set -eu

APP_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
set -a
. "$APP_DIR/.env"
set +a

: "${ZOHO_SYNC_TOKEN:?Falta ZOHO_SYNC_TOKEN en tickets-app/.env}"

/usr/bin/curl -fsS --max-time 90 -X POST \
  -H "x-zoho-sync-token: $ZOHO_SYNC_TOKEN" \
  "https://majlis.es/tickets/api/zoho/sync-invitations" >/dev/null

# Marca interna para poder comprobar desde cPanel/Web Disk que el cron se ha
# ejecutado y la sincronización ha terminado correctamente.
date -u '+%Y-%m-%dT%H:%M:%SZ' > "$APP_DIR/tmp/zoho-sync-cron-last-success.txt"
