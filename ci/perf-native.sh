#!/usr/bin/env bash
# Запускає сервер без Docker і виконує сценарії k6, назви яких передано аргументами
source ci/lib.sh
{ nproc; free -m | head -2; node --version; psql --version; k6 version; } > out/machine.txt
node src/server.js > out/server.log 2>&1 & SERVER=$!
memory() { echo "Пам'ять процесу сервера $1: $(awk '/VmRSS/ {printf "%.1f МБ", $2 / 1024}' "/proc/$SERVER/status")"; }
for _ in $(seq 30); do curl -sf localhost:4567/health && break; sleep 1; done
k6 run tests/performance-tests/tests/smoke-test.js 2>&1 | tee out/smoke.txt
hurl --test tests/*.hurl --variables-file tests/variables.properties 2>&1 | tee out/hurl.txt
npm test 2>&1 | tee out/npm-test.txt
for name in "$@"; do
  before=$(memory "до тесту")
  run_k6 "$name" "tests/performance-tests/scenarios/$name.js"
  { echo "$before"; memory "після тесту"; } | tee -a "out/$name.txt"
  curl -s -w ' HTTP %{http_code}\n' localhost:4567/health | tee -a "out/$name.txt"
  sleep 15
done
