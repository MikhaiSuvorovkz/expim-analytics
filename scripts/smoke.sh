#!/usr/bin/env bash
# Проверка запущенной системы на чистой базе: вход, права и контрольные суммы из задания.
# Использование: scripts/smoke.sh http://127.0.0.1:8186 (пароль администратора в EXPIM_ADMIN_PASSWORD)
set -euo pipefail
base=$1
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT

expect() {
  if [[ "$2" != "$3" ]]; then echo "ОШИБКА: $1. Ожидали $3, получили $2" >&2; exit 1; fi
  echo "ок: $1"
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

expect 'страница открывается' "$(status "$base/")" 200
expect 'отчёт закрыт без входа' "$(status "$base/api/analytics/overview")" 401
expect 'неверный пароль отклонён' "$(status --json '{"login":"admin","password":"wrong-password"}' "$base/api/access/login")" 401
expect 'администратор входит' "$(jq -n '{login:"admin",password:env.EXPIM_ADMIN_PASSWORD}' | status -c "$jar" --json @- "$base/api/access/login")" 200
report=$(curl -sf -b "$jar" "$base/api/analytics/overview?from=2026-12-01&to=2026-12-07")
expect 'выручка, прибыль и остаток в копейках' "$(jq -r '.totals | "\(.revenue) \(.profit) \(.value)"' <<<"$report")" '690000 161000 280000'
expect 'отчёт по складу' "$(status -b "$jar" "$base/api/analytics/warehouse?to=2026-12-05")" 200
