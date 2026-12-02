#!/bin/sh
set -eu

destination=${1:?Provide a protected backup directory}
script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

if output=$(
    {
        sh "$script_dir/postgres-backup.sh" backup prod "$destination" || exit 1
        find "$destination" -maxdepth 1 -type f -name 'poros-prod-*.dump' -mmin +10080 -delete || exit 1
    } 2>&1
); then
    logger -t poros-cloud-backup -- "Backup succeeded: $output"
else
    logger -p user.err -t poros-cloud-backup -- "Backup or retention failed: $output"
    printf '%s\n' "$output" >&2
    exit 1
fi
