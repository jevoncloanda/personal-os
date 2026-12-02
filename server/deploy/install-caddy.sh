#!/bin/sh
set -eu

[ "$(id -u)" -eq 0 ] || { echo 'Run with sudo on the Caddy host' >&2; exit 1; }
[ "$#" -ge 1 ] && [ "$#" -le 2 ] && [ -f "$1" ] ||
    { echo 'Provide the reviewed Poros site file and, for an update, the exact previous site file' >&2; exit 2; }

config=/etc/caddy/Caddyfile
if [ "$#" -eq 1 ] && grep -Fq 'poros-api.jevoncl.com' "$config"; then
    echo 'Poros hostname already appears in the Caddyfile. Review it before making changes.' >&2
    exit 1
fi

backup_dir=$(mktemp -d /etc/caddy/.poros-backup.XXXXXX)
backup=$backup_dir/Caddyfile
candidate=$(mktemp /etc/caddy/.poros-candidate.XXXXXX)
trap 'rm -f -- "$candidate"' EXIT
cp -p -- "$config" "$backup"
cp -p -- "$backup" "$candidate"
if [ "$#" -eq 2 ]; then
    python3 - "$backup" "$1" "$2" > "$candidate" <<'PYTHON'
import sys
from pathlib import Path

config, replacement, previous = (Path(path).read_bytes().rstrip(b"\n") + b"\n"
                                 for path in sys.argv[1:])
site = b"poros-api.jevoncl.com {\n"
if not previous.startswith(site) or not replacement.startswith(site) or config.count(previous) != 1:
    sys.exit("Expected exactly one copy of the previous Poros site block in the Caddyfile")
sys.stdout.buffer.write(config.replace(previous, replacement, 1))
PYTHON
else
    printf '\n' >> "$candidate"
    cat -- "$1" >> "$candidate"
fi
caddy validate --config "$candidate" --adapter caddyfile
cmp -s -- "$backup" "$config" || { echo 'Caddyfile changed during validation' >&2; exit 1; }

mv -f -- "$candidate" "$config"
if ! systemctl reload caddy; then
    cp -p -- "$backup" "$candidate"
    mv -f -- "$candidate" "$config"
    systemctl reload caddy
    echo "Poros Caddy reload failed. Restored $backup." >&2
    exit 1
fi

printf 'Poros Caddy route installed. Previous configuration is in %s\n' "$backup"
