#!/usr/bin/env bash
# Зберігає вміст out/ у гілці ci-results/<назва>
set -euo pipefail
cd out && git init -q -b results && git add -A
git -c user.name=github-actions -c user.email=github-actions@users.noreply.github.com commit -qm "Results of ${GITHUB_SHA}"
git push -qf "https://x-access-token:${GH_TOKEN:?}@github.com/${GITHUB_REPOSITORY}" "results:ci-results/$1"
