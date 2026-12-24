#!/usr/bin/env bash
# Nightly Postgres backup for the field app.
# Uses pg_dump on this machine. No paid backup service.
# DATABASE_URL must already be set in the environment. This script never prints it.
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is not set. Nothing was backed up." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump is not installed. Install the Postgres client tools, then run this again." >&2
  exit 1
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
out_dir="${BACKUP_DIR:-$root/backups}"
mkdir -p "$out_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$out_dir/eas-field-${stamp}.dump"

pg_dump --no-owner --format=custom --file="$file" "$DATABASE_URL"
echo "Wrote $file"
