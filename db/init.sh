#!/usr/bin/env bash
# Виконується один раз під час створення бази: спочатку міграції, потім налаштування реплікації, якщо воно є
set -euo pipefail
for file in /migrations/*.sql; do
  echo "Applying $file"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$file"
done
if [ -f /replication.sh ]; then bash /replication.sh; fi
