#!/usr/bin/env bash
# Master: користувач реплікації, слоти для двох реплік та правило pg_hba лише для нього
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v user="$REPLICATION_USER" -v password="$REPLICATION_PASSWORD" <<'SQL'
CREATE ROLE :"user" WITH LOGIN REPLICATION PASSWORD :'password';
-- Слоти створюємо одразу з резервуванням WAL, щоб він не зник, доки репліки копіюють дані
SELECT pg_create_physical_replication_slot('replica1', true), pg_create_physical_replication_slot('replica2', true);
SQL
echo "host replication $REPLICATION_USER samenet scram-sha-256" >> "$PGDATA/pg_hba.conf"
