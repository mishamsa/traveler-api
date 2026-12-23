#!/usr/bin/env bash
# Запускає сервер без Docker і виконує сценарії k6, назви яких передано аргументами
set -euo pipefail
mkdir -p out; ulimit -n 65535
{ nproc; free -m | head -2; node --version; psql --version; k6 version; } > out/machine.txt
npm start > out/server.log 2>&1 &
for _ in $(seq 30); do curl -sf localhost:4567/health && break; sleep 1; done
k6 run tests/performance-tests/tests/smoke-test.js 2>&1 | tee out/smoke.txt
hurl --test tests/*.hurl --variables-file tests/variables.properties 2>&1 | tee out/hurl.txt
npm test 2>&1 | tee out/npm-test.txt
for name in "$@"; do
  REPORT="out/$name.json" k6 run -q "tests/performance-tests/scenarios/$name.js" 2>&1 | tee "out/$name.txt"
  curl -s -w ' HTTP %{http_code}\n' localhost:4567/health | tee -a "out/$name.txt"
  sleep 15
done
