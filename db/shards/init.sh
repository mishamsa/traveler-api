#!/usr/bin/env bash
# Створює на вузлі чотири бази зі змінної SHARDS і застосовує до кожної міграції
set -euo pipefail
for shard in $SHARDS; do
  createdb -U "$POSTGRES_USER" "db_$shard"
  for file in /migrations/*.sql; do
    psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "db_$shard" -f "$file"
  done
done
