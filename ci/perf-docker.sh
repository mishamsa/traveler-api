#!/usr/bin/env bash
# Той самий тест на тому самому комп'ютері: без Docker, у контейнерах без обмежень і з обмеженнями
source ci/lib.sh
sed 's/change_me/travel/' .env.example > .env
npm ci --silent && npm run migrate
npm start > out/server.log 2>&1 & SERVER=$!
wait_api; run_load native
pkill -P $SERVER; kill $SERVER 2>/dev/null || true
sudo systemctl stop postgresql

# Версія PostgreSQL у контейнері та сама, що й у системі, щоб порівнювати лише вплив Docker
export PG_VERSION=16 APP_CPUS=4 DB_CPUS=4
docker compose up -d --build --wait
run_load docker
docker compose down -v

export APP_CPUS=1.0 DB_CPUS=1.0
docker compose up -d --wait
run_load docker-limits
docker compose down -v

unset PG_VERSION
docker compose up -d --wait
{ echo '$ docker compose ps'; docker compose ps --format 'table {{.Name}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
  echo; echo '$ docker stats --no-stream'; docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'
  echo; echo '$ curl localhost:4567/health'; curl -s localhost:4567/health; echo
  echo; echo '$ docker compose logs postgres'; docker compose logs --no-color --tail 6 postgres; } | tee out/compose.txt
hurl_tests 2>&1 | tee out/hurl.txt
