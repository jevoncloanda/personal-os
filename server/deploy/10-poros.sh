#!/bin/sh
set -eu

read_password() {
    value=$(cat "/run/secrets/$1")
    case "$value" in
        *[!a-zA-Z0-9_-]*|'')
            echo "Invalid PostgreSQL secret file: $1" >&2
            return 1
            ;;
    esac
    if [ "${#value}" -lt 32 ]; then
        echo "PostgreSQL secret file is too short: $1" >&2
        return 1
    fi
    printf '%s' "$value"
}

prod_api=$(read_password prod_api_password)
prod_migrate=$(read_password prod_migrate_password)
admin=$(read_password postgres_admin)

distinct=$(printf '%s\n' "$prod_api" "$prod_migrate" "$admin" |
    sort -u | wc -l)
if [ "$distinct" -ne 3 ]; then
    echo 'Every Poros PostgreSQL role requires a distinct password' >&2
    return 1
fi

# The official entrypoint sources this file during a new volume's initialization.
# psql reads secret values from its environment rather than command-line arguments.
POROS_PROD_API="$prod_api" POROS_PROD_MIGRATE="$prod_migrate" \
psql -X --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 <<'SQL'
\getenv prod_api POROS_PROD_API
\getenv prod_migrate POROS_PROD_MIGRATE
CREATE ROLE poros_prod_api LOGIN NOINHERIT PASSWORD :'prod_api';
CREATE ROLE poros_prod_migrate LOGIN NOINHERIT PASSWORD :'prod_migrate';
CREATE DATABASE poros_cloud_prod OWNER poros_prod_migrate;
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
REVOKE ALL ON DATABASE poros_cloud_prod FROM PUBLIC;
GRANT CONNECT ON DATABASE poros_cloud_prod TO poros_prod_api;

\connect poros_cloud_prod
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO poros_prod_api;
ALTER DEFAULT PRIVILEGES FOR ROLE poros_prod_migrate IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO poros_prod_api;
SQL

unset prod_api prod_migrate admin distinct
touch "$PGDATA/.poros-initialized"
