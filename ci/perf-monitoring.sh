#!/usr/bin/env bash
# Стрес-тест із моніторингом, знімки Grafana та Prometheus
source ci/lib.sh
sed 's/change_me_too/rep/;s/change_me_3/grafana/;s/change_me/travel/' .env.example > .env
sudo systemctl stop postgresql
export COMPOSE_FILE=docker-compose.yml:compose.monitoring.yml
docker compose up -d --build --wait || { docker compose logs --tail 50; exit 1; }
python3 -m venv /tmp/venv && /tmp/venv/bin/pip -q install playwright
hurl_tests 2>&1 | tail -6
curl -s localhost:4567/metrics | grep -E '^(http_request_duration_seconds_count|db_pool|optimistic)' | tee out/metrics.txt
REPORT=out/stress.json k6 run -q tests/performance-tests/scenarios/stress.js 2>&1 | tee out/stress.txt
/tmp/venv/bin/python ci/grafana.py dashboard
docker compose stop postgres; sleep 50
/tmp/venv/bin/python ci/grafana.py alerts
