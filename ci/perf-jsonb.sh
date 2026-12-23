#!/usr/bin/env bash
# Окрема таблиця локацій проти JSONB: 100 тисяч планів по 5 локацій, той самий тест k6
source ci/lib.sh
sed 's/change_me_too/rep/;s/change_me_3/grafana/;s/change_me/travel/' .env.example > .env
sudo systemctl stop postgresql
export APP_CPUS=1.5
docker compose up -d --build --wait
sql() { docker compose exec -T postgres psql -U travel -d travel_planner_prod "$@"; }
sql -q <<'SQL'
INSERT INTO travel_plans (title, description, budget, currency)
SELECT 'План ' || i, 'Опис подорожі ' || i, (i % 5000), 'EUR' FROM generate_series(1, 100000) i;
INSERT INTO locations (travel_plan_id, name, address, latitude, longitude, visit_order, budget, notes)
SELECT p.id, 'Локація ' || n, n || ' Main Street', 48.85 + n, 2.29 + n, n, 25.5 * n, 'Забронювати квитки'
FROM travel_plans p CROSS JOIN generate_series(1, 5) n;
ALTER TABLE travel_plans DROP COLUMN locations;
SQL
# Повторна міграція переносить усі 500 тисяч локацій у JSONB
{ time sql -q < db/migrations/003_locations_jsonb.sql; } 2>&1 | grep real | sed 's/real/Час міграції 500 000 локацій:/' | tee out/analysis.txt
sql -q -c 'VACUUM (FULL, ANALYZE)'
id=$(sql -Atc 'SELECT id FROM travel_plans LIMIT 1 OFFSET 50000'); location=$(sql -Atc "SELECT id FROM locations WHERE travel_plan_id = '$id' LIMIT 1")
{
  echo; echo '$ розмір'; sql -c "SELECT count(*) AS plans, sum(jsonb_array_length(locations)) AS locations_jsonb, (SELECT count(*) FROM locations) AS locations_table FROM travel_plans" \
    -c "SELECT pg_size_pretty(pg_total_relation_size('locations')) AS \"таблиця locations з індексами\", pg_size_pretty(sum(pg_column_size(locations))) AS \"дані JSONB\", pg_size_pretty(pg_relation_size('idx_plans_locations')) AS \"індекс GIN\" FROM travel_plans"
  for q in "SELECT * FROM locations WHERE travel_plan_id = '$id' ORDER BY visit_order" "SELECT locations FROM travel_plans WHERE id = '$id'" \
           "SELECT * FROM locations WHERE id = '$location'" "SELECT id FROM travel_plans WHERE locations @> '[{\"id\": \"$location\"}]'"; do
    echo; echo "\$ $q"; sql -At -c "$q" >/dev/null; sql -At -c "EXPLAIN (ANALYZE, BUFFERS OFF) $q"
  done
} | tee -a out/analysis.txt

# Однакова підготовка перед кожним прогоном і чергування, щоб порядок не впливав на результат
for round in 1 2; do
  for storage in relational jsonb; do
    LOCATIONS_STORAGE=$storage docker compose up -d --wait
    sql -q -c 'VACUUM ANALYZE' -c CHECKPOINT; sleep 10
    run_load "$storage-$round"
  done
done
hurl_tests 2>&1 | tee out/hurl.txt
