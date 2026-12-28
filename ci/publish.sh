#!/usr/bin/env bash
# Зберігає вміст out/ у гілці ci-results/<назва> (останній запуск) та ci-logs/<назва>-<номер запуску> (не перезаписується)
set -euo pipefail
{ echo "Запуск: ${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
  echo "Коміт:  ${GITHUB_SHA}"
  echo "Дата:   $(date -u +%FT%TZ)"; } > out/run.txt
cd out && git init -q -b results && git add -A
git -c user.name=github-actions -c user.email=github-actions@users.noreply.github.com commit -qm "Results of ${GITHUB_SHA}"
remote="https://x-access-token:${GH_TOKEN:?}@github.com/${GITHUB_REPOSITORY}"
git push -qf "$remote" "results:ci-results/$1"
git push -q "$remote" "results:ci-logs/$1-${GITHUB_RUN_ID}"
