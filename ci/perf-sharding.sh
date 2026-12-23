#!/usr/bin/env bash
# Одна база проти 16 секцій: з тим самим сумарним процесорним часом і з удвічі більшим
source ci/lib.sh
sed 's/change_me_too/rep/;s/change_me/travel/' .env.example > .env
sudo systemctl stop postgresql
export APP_CPUS=1.5

DB_CPUS=1.0 docker compose up -d --build --wait
run_load single
docker compose down -v

export COMPOSE_FILE=compose.sharding.yml
DB_CPUS=0.25 docker compose up -d --build --wait
run_load shards-same-cpu
docker compose down -v

DB_CPUS=0.5 docker compose up -d --wait
run_load shards-double-cpu
hurl_tests 2>&1 | tee out/hurl.txt
sql() { docker compose exec -T "$1" psql -U travel -d "$2" "${@:3}"; }
{
  for i in $(seq 200); do curl -s -XPOST localhost:4567/api/travel-plans -H 'Content-Type: application/json' -d "{\"title\":\"План $i\"}" -o /tmp/plan; done
  id=$(jq -r .id /tmp/plan); key=${id: -1}
  curl -s -XPOST "localhost:4567/api/travel-plans/$id/locations" -H 'Content-Type: application/json' -d '{"name":"Paris"}' > /tmp/location
  echo '$ docker compose ps'; docker compose ps --format 'table {{.Name}}\t{{.Status}}'
  echo; echo "План $id, локація $(jq -r .id /tmp/location) -> db_$key"
  sql "postgres_0$((16#$key / 4))" "db_$key" -c "SELECT current_database(), p.title, l.name FROM travel_plans p JOIN locations l ON l.travel_plan_id = p.id WHERE p.id = '$id'"
  echo 'Кількість планів у кожній базі:'
  for i in $(seq 0 15); do k=$(printf '%x' "$i"); printf 'postgres_0%d/db_%s: %s\n' $((i / 4)) "$k" "$(sql "postgres_0$((i / 4))" "db_$k" -Atc "SELECT count(*) FROM travel_plans WHERE title LIKE 'План %'")"; done | paste - - - -
} | tee out/shards.txt
{
  cli() { echo "\$ shard-sql.js  $1"; echo "$1" | docker compose exec -T app node tools/shard-sql.js - 2>&1 || true; echo; }
  cli "ALTER TABLE travel_plans ADD COLUMN rating int;"
  sql postgres_02 db_9 -qc 'CREATE TABLE audit (id int)'
  echo '(у db_9 заздалегідь створено таблицю audit, тож тут сценарій має не вдатися)'
  cli "CREATE TABLE stats (id int); CREATE TABLE audit (id int);"
  echo '$ чи лишилася таблиця stats у db_0?'; sql postgres_00 db_0 -Atc "SELECT coalesce(to_regclass('stats')::text, 'немає, зміни скасовано')"
} | tee out/cli.txt
