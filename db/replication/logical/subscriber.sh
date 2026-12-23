#!/usr/bin/env bash
# Replica: таблиці вже створено тими самими міграціями, лишається підписатися на зміни master.
# DDL логічна реплікація не переносить, тому міграції треба запускати на обох серверах.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v connection="host=postgres port=5432 dbname=$POSTGRES_DB user=$REPLICATION_USER password=$REPLICATION_PASSWORD" <<'SQL'
CREATE SUBSCRIPTION traveler_sub CONNECTION :'connection' PUBLICATION traveler_pub WITH (copy_data = true);
SQL
