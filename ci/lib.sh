# Спільні функції порівняння продуктивності
set -euo pipefail
mkdir -p out; ulimit -n 65535

wait_api() { for _ in $(seq 60); do curl -sf localhost:4567/health >/dev/null && return; sleep 1; done; echo 'API не відповідає'; docker compose logs --tail 50; exit 1; }

run_load() { # назва результату
  echo "== $1"
  local stats=''
  k6 run -q tests/performance-tests/scenarios/warmup.js >/dev/null 2>&1 || true
  if docker compose ps -q 2>/dev/null | grep -q .; then
    (sleep 150; docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}' > "out/$1-stats.txt") & stats=$!
  fi
  REPORT="out/$1.json" k6 run -q tests/performance-tests/scenarios/load.js 2>&1 | tee "out/$1.txt"
  # Чекаємо лише на docker stats: сервер без Docker теж працює у фоні
  [ -z "$stats" ] || wait "$stats" || true
}

hurl_tests() { hurl --test tests/*.hurl --variables-file tests/variables.properties; }
