#!/usr/bin/env bash
# Replica: за першого запуску копіює весь кластер master, далі отримує від нього WAL.
# Окремих міграцій не потрібно: зміни схеми надходять разом із даними.
set -euo pipefail
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  install -d -m 700 -o postgres -g postgres "$PGDATA"
  # -R створює standby.signal і параметри під'єднання, -S вказує слот, створений на master
  PGPASSWORD="$REPLICATION_PASSWORD" gosu postgres pg_basebackup \
    -d "host=postgres user=$REPLICATION_USER application_name=$REPLICA_NAME" \
    -D "$PGDATA" -X stream -R -S "$REPLICA_NAME"
fi
exec docker-entrypoint.sh postgres
