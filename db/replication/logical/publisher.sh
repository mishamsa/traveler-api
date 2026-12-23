#!/usr/bin/env bash
# Master: користувач реплікації, публікація всіх таблиць і дозвіл на під'єднання з мережі Docker
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v user="$REPLICATION_USER" -v password="$REPLICATION_PASSWORD" <<'SQL'
CREATE ROLE :"user" WITH LOGIN REPLICATION PASSWORD :'password';
GRANT USAGE ON SCHEMA public TO :"user";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO :"user";
CREATE PUBLICATION traveler_pub FOR ALL TABLES;
SQL
