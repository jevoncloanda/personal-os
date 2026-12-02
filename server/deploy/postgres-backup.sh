#!/bin/sh
set -eu

usage() {
    echo 'Usage: sh deploy/postgres-backup.sh backup prod DESTINATION_DIRECTORY' >&2
    echo '       sh deploy/postgres-backup.sh verify-restore DUMP poros_restore_NAME' >&2
    exit 2
}

[ "$#" -eq 3 ] || usage
server_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)

postgres() (
    cd "$server_dir"
    docker compose --env-file "${POROS_ENV_FILE:-.env.deploy}" -f compose.deploy.yaml \
        exec -T --user postgres postgres "$@"
)

case "$1" in
    backup)
        [ "$2" = prod ] || usage
        umask 077
        mkdir -p -- "$3"
        timestamp=$(date -u +%Y%m%dT%H%M%SZ)
        temporary=$(mktemp -- "$3/.poros-$2-$timestamp-XXXXXX")
        trap 'rm -f -- "$temporary"' EXIT
        trap 'exit 1' HUP INT TERM

        if ! postgres pg_dump --no-password --format=custom --dbname="poros_cloud_$2" > "$temporary"; then
            echo "Poros $2 backup failed" >&2
            exit 1
        fi
        filename=${temporary##*/}
        archive=$3/${filename#.}.dump
        mv -- "$temporary" "$archive"
        printf '%s\n' "$archive"
        ;;
    verify-restore)
        [ -s "$2" ] && [ -f "$2" ] || { echo 'Dump must be a nonempty regular file' >&2; exit 2; }
        case "$3" in
            poros_restore_?*) ;;
            *) usage ;;
        esac
        case "$3" in *[!a-z0-9_]*) usage ;; esac
        [ "${#3}" -le 63 ] || usage

        # Keep connections disabled until PUBLIC has lost its default CONNECT grant.
        if ! postgres psql -X --no-password --dbname=postgres --set=ON_ERROR_STOP=1 \
            -c "CREATE DATABASE $3 TEMPLATE template0 ALLOW_CONNECTIONS false" \
            -c "REVOKE ALL ON DATABASE $3 FROM PUBLIC" \
            -c "ALTER DATABASE $3 ALLOW_CONNECTIONS true"; then
            echo 'Could not create a new isolated verification database' >&2
            exit 1
        fi
        if ! postgres pg_restore --no-password --single-transaction --no-owner --no-privileges \
            --dbname="$3" < "$2"; then
            echo "Restore failed. The isolated database $3 remains for inspection." >&2
            exit 1
        fi
        printf 'Restored into %s for operator verification\n' "$3"
        ;;
    *) usage ;;
esac
