#!/usr/bin/env bash
# Порівнює роботу без реплікації, з логічною, фізичною асинхронною та синхронною
source ci/lib.sh
sed 's/change_me_too/rep/;s/change_me/travel/' .env.example > .env
sudo systemctl stop postgresql
set -a; . ./.env; set +a
export PGPASSWORD=$DB_PASSWORD
query() { psql -h 127.0.0.1 -p "$1" -U "$DB_USER" -d "$DB_NAME" -Atc "$2"; }
FINGERPRINT="SELECT 'plans=' || (SELECT count(*) FROM travel_plans) || ' md5=' || (SELECT md5(coalesce(string_agg(p::text, '' ORDER BY id), '')) FROM travel_plans p) || ' locations=' || (SELECT count(*) FROM locations) || ' md5=' || (SELECT md5(coalesce(string_agg(l::text, '' ORDER BY id), '')) FROM locations l)"

compare() { # порти реплік
  curl -s -XPOST localhost:4567/api/travel-plans -H 'Content-Type: application/json' -d '{"title":"Європа","budget":2000,"currency":"EUR"}' > /tmp/plan
  id=$(jq -r .id /tmp/plan)
  for city in Paris Rome Madrid; do curl -s -o /dev/null -XPOST "localhost:4567/api/travel-plans/$id/locations" -H 'Content-Type: application/json' -d "{\"name\":\"$city\"}"; done
  sleep 3
  master=$(query 5432 "$FINGERPRINT"); echo "master :5432   $master"
  for port in "$@"; do
    replica=$(query "$port" "$FINGERPRINT"); echo "replica :$port $replica"
    [ "$master" = "$replica" ] || { echo 'ДАНІ ВІДРІЗНЯЮТЬСЯ'; exit 1; }
  done
  for port in 5432 "$1"; do echo; echo "\$ psql -h 127.0.0.1 -p $port"; PGOPTIONS='-c timezone=UTC' psql -h 127.0.0.1 -p "$port" -U "$DB_USER" -d "$DB_NAME" -c "SELECT p.title, l.name, l.visit_order, l.created_at FROM travel_plans p JOIN locations l ON l.travel_plan_id = p.id WHERE p.id = '$id' ORDER BY 3"; done
}

variant() { # назва, файли compose
  local name=$1; shift
  export COMPOSE_FILE; COMPOSE_FILE=$(IFS=:; echo "$*")
  docker compose up -d --build --wait || { docker compose logs --tail 80; exit 1; }
  hurl_tests 2>&1 | tail -6 | tee "out/$name-hurl.txt"
}
finish() { docker compose ps --format 'table {{.Name}}\t{{.Status}}\t{{.Ports}}' | tee "out/$1-ps.txt"; docker compose down -v; }

variant none docker-compose.yml
run_load none; finish none

variant logical docker-compose.yml compose.logical.yml
run_load logical
{ compare 55432; echo; psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -c "SELECT slot_name, plugin, slot_type, active FROM pg_replication_slots" -c "SELECT application_name, state, sync_state FROM pg_stat_replication"; } | tee out/logical-check.txt
finish logical

STAT="SELECT application_name, state, sync_state, pg_wal_lsn_diff(sent_lsn, replay_lsn) AS lag_bytes FROM pg_stat_replication ORDER BY 1"
variant physical docker-compose.yml compose.physical.yml
run_load physical
{ compare 55432 55433; echo; psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -c "$STAT"
  echo '$ запис у репліку'; psql -h 127.0.0.1 -p 55432 -U "$DB_USER" -d "$DB_NAME" -c "DELETE FROM travel_plans" 2>&1 || true
  echo '$ DDL на master видно в репліці'; query 5432 'CREATE TABLE ddl_demo (id int)'; sleep 1; query 55432 "SELECT to_regclass('ddl_demo')"; } | tee out/physical-check.txt
finish physical

variant sync docker-compose.yml compose.physical.yml compose.sync.yml
run_load sync
{ compare 55432 55433; echo; psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -c "$STAT"
  echo '$ одну репліку зупинено: запис працює'; docker compose stop replica2 2>/dev/null
  curl -s -m 5 -o /dev/null -w 'POST: HTTP %{http_code}, %{time_total} с\n' -XPOST localhost:4567/api/travel-plans -H 'Content-Type: application/json' -d '{"title":"Одна репліка"}'
  echo '$ зупинено обидві: COMMIT чекає'; docker compose stop replica1 2>/dev/null
  curl -s -m 5 -o /dev/null -w 'POST: HTTP %{http_code}, %{time_total} с\n' -XPOST localhost:4567/api/travel-plans -H 'Content-Type: application/json' -d '{"title":"Без реплік"}' || true
  docker compose start replica1 2>/dev/null; sleep 5
  echo '$ репліка повернулася'; curl -s -m 10 -o /dev/null -w 'POST: HTTP %{http_code}, %{time_total} с\n' -XPOST localhost:4567/api/travel-plans -H 'Content-Type: application/json' -d '{"title":"Після відновлення"}'; } | tee out/sync-check.txt
finish sync
