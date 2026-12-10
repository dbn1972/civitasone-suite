#!/usr/bin/env bash
# start-stack.sh — builds and starts every CivitasOne service on its registry port.
# All services log to /tmp/civitas-stack/<svc>.log  (backgrounded).
# Run stop-stack.sh to kill them.
#
# Usage: bash scripts/dev/start-stack.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="/tmp/civitas-stack"
PID_DIR="/tmp/civitas-stack/pids"
mkdir -p "$LOG_DIR" "$PID_DIR"

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "[build] compiling service dist/ (turbo build)..."
  (cd "$ROOT" && pnpm turbo run build --filter='./services/*' --output-logs=errors-only)
fi

# START_STACK_ONLY="gateway-service,inventory-service,..." starts just those entries
# (names exactly as passed to start_svc below). Used by CI lanes that probe a handful
# of live endpoints (quality-gates-schema's L3 drift regressions) and must not pay for
# -- or be broken by -- the whole fleet. Unset = the full stack, as before.
only_filter() { [ -z "${START_STACK_ONLY:-}" ] || [[ ",${START_STACK_ONLY}," == *",$1,"* ]]; }

# Stop stale processes so fresh dist is loaded. A partial start (START_STACK_ONLY)
# must not stop services it was not asked about; start_svc replaces its own port's
# stale listener anyway.
if [ -z "${START_STACK_ONLY:-}" ] && [ -x "$ROOT/scripts/dev/stop-stack.sh" ]; then
  bash "$ROOT/scripts/dev/stop-stack.sh" 2>/dev/null || true
  sleep 1
fi

# ── Common env for all services ───────────────────────────────────────────────
export REDIS_URL="${REDIS_URL:-redis://localhost:6381}"
export QUEUE_DRIVER="${QUEUE_DRIVER:-sqs}"
export AWS_ENDPOINT_URL="${AWS_ENDPOINT_URL:-http://localhost:4566}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-ap-south-1}"
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"
export CACHE_DRIVER="${CACHE_DRIVER:-memory}"
export JWT_ALGORITHM="${JWT_ALGORITHM:-HS256}"
export JWT_SECRET="${JWT_SECRET:-civitasone-dev-secret}"
export INTERNAL_SERVICE_SECRET="${INTERNAL_SERVICE_SECRET:-civitasone-internal-dev-secret}"
export LOG_LEVEL="${LOG_LEVEL:-warn}"
export NODE_ENV="development"
# N-X8: explicit dev opt-in so HS256 tid-less tokens may pick the tenant via x-tenant-id.
export ALLOW_HEADER_TENANT="${ALLOW_HEADER_TENANT:-true}"

# Dev-only at-rest-encryption / signing secrets. NODE_ENV is pinned to
# "development" above, the same posture ecosystem.config.js uses (it falls back
# to these same non-secret placeholder values only when NODE_ENV is
# development/test). Without them procurement-service (PII_ENC_KEY, fail-fast in
# index.ts) and citizen-service (CITIZEN_PII_KEY, asserted in buildApp) exit at
# boot on a clean runner, which then 502s every screen routed to them.
# A developer or CI job that already exports a real value keeps it.
export PII_ENC_KEY="${PII_ENC_KEY:-civitasone-hrms-pii-dev-key-not-for-prod}"
export CITIZEN_PII_KEY="${CITIZEN_PII_KEY:-civitasone-citizen-pii-dev-key-not-for-prod}"
export CRM_PII_KEY="${CRM_PII_KEY:-civitasone-crm-pii-dev-key-not-for-prod}"
export MFA_ENC_KEY="${MFA_ENC_KEY:-civitasone-identity-mfa-dev-key-not-for-prod}"
export AWS_ENDPOINT_URL="${AWS_ENDPOINT_URL:-http://localhost:4566}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-ap-south-1}"
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"
# court / meeting / visitor each fail closed at boot without their at-rest PII key
# (same dev-only placeholder contract as ecosystem.config.js piiKey()).
export COURT_PII_KEY="${COURT_PII_KEY:-civitasone-court-pii-dev-key-not-for-prod}"
export MEETING_PII_KEY="${MEETING_PII_KEY:-civitasone-meeting-pii-dev-key-not-for-prod}"
export VISITOR_PII_KEY="${VISITOR_PII_KEY:-civitasone-visitor-pii-dev-key-not-for-prod}"

# ── Start helper ─────────────────────────────────────────────────────────────
start_svc() {
  local name="$1"
  local dir="$2"
  local port="$3"
  local main="$4"
  shift 4
  local extra_env=("$@")

  only_filter "$name" || return 0

  local pidfile="$PID_DIR/${name}.pid"

  # Always replace stale listeners on this port
  local stale
  stale=$(ss -tlnp 2>/dev/null | grep ":${port} " | grep -oP 'pid=\K[0-9]+' | head -1 || true)
  if [ -n "$stale" ]; then
    echo "[restart] ${name} replacing stale pid ${stale} on :${port}"
    kill "$stale" 2>/dev/null || true
    sleep 0.2
  fi

  echo "[start] ${name} on :${port}"
  (
    cd "$dir"
    env PORT="$port" "${extra_env[@]}" \
      node "$main" \
      >> "$LOG_DIR/${name}.log" 2>&1
  ) &
  echo $! > "$pidfile"
}

# ── Services ─────────────────────────────────────────────────────────────────
start_svc identity-service "$ROOT/services/identity-service"     3001 dist/index.js \
  DATABASE_URL="postgres://identity_svc:identity_dev_pw@localhost:5435/civitas_identity"

start_svc tenant-service   "$ROOT/services/tenant-service"       3002 dist/index.js \
  DATABASE_URL="postgres://tenant_svc:tenant_dev_pw@localhost:5435/civitas_tenant"

start_svc policy-service   "$ROOT/services/policy-service"       3003 dist/index.js \
  DATABASE_URL="postgres://policy_svc:policy_dev_pw@localhost:5435/civitas_policy"

start_svc audit-service    "$ROOT/services/audit-service"        3004 dist/index.js \
  DATABASE_URL="postgres://audit_svc:audit_dev_pw@localhost:5435/civitas_audit"

start_svc install-service  "$ROOT/services/install-service"      3005 dist/index.js \
  DATABASE_URL="postgres://install_svc:install_dev_pw@localhost:5435/civitas_install"

start_svc notification-service "$ROOT/services/notification-service" 3006 dist/index.js \
  DATABASE_URL="postgres://notification_svc:notification_dev_pw@localhost:5435/civitas_notification"

start_svc finance-service  "$ROOT/services/finance-service"      3007 dist/index.js \
  DATABASE_URL="postgres://finance_svc:finance_dev_pw@localhost:5435/civitas_finance"

start_svc procurement-service "$ROOT/services/procurement-service" 3008 dist/index.js \
  DATABASE_URL="postgres://procurement_svc:procurement_dev_pw@localhost:5435/civitas_procurement"

start_svc contract-service "$ROOT/services/contract-service"     3009 dist/index.js \
  DATABASE_URL="postgres://contract_svc:contract_dev_pw@localhost:5435/civitas_contract"

start_svc estab-service    "$ROOT/services/estab-service"        3010 dist/index.js \
  DATABASE_URL="postgres://estab_svc:estab_dev_pw@localhost:5435/civitas_estab"

start_svc stock-service    "$ROOT/services/stock-service"        3011 dist/index.js \
  DATABASE_URL="postgres://stock_svc:stock_dev_pw@localhost:5435/civitas_stock"

start_svc hrms-service     "$ROOT/services/hrms-service"         3012 dist/index.js \
  DATABASE_URL="postgres://hrms_svc:hrms_dev_pw@localhost:5435/civitas_hrms"

start_svc payroll-service  "$ROOT/services/payroll-service"      3013 dist/index.js \
  DATABASE_URL="postgres://payroll_svc:payroll_dev_pw@localhost:5435/civitas_payroll"

start_svc project-service  "$ROOT/services/project-service"      3014 dist/index.js \
  DATABASE_URL="postgres://project_svc:project_dev_pw@localhost:5435/civitas_project"

start_svc asset-service    "$ROOT/services/asset-service"        3015 dist/index.js \
  DATABASE_URL="postgres://asset_svc:asset_dev_pw@localhost:5435/civitas_asset"

start_svc report-service   "$ROOT/services/report-service"       3016 dist/index.js \
  DATABASE_URL="postgres://report_svc:report_dev_pw@localhost:5435/civitas_report"

start_svc plugin-service   "$ROOT/services/plugin-service"       3017 dist/index.js \
  DATABASE_URL="postgres://plugin_svc:plugin_dev_pw@localhost:5435/civitas_plugin"

start_svc theme-service    "$ROOT/services/theme-service"        3018 dist/index.js \
  DATABASE_URL="postgres://theme_svc:theme_dev_pw@localhost:5435/civitas_theme"

start_svc grant-service    "$ROOT/services/grant-service"        3019 dist/index.js \
  DATABASE_URL="postgres://grant_svc:grant_dev_pw@localhost:5435/civitas_grant"

start_svc citizen-service  "$ROOT/services/citizen-service"      3020 dist/index.js \
  DATABASE_URL="postgres://citizen_svc:citizen_dev_pw@localhost:5435/civitas_citizen"

start_svc legal-service    "$ROOT/services/legal-service"        3021 dist/index.js \
  DATABASE_URL="postgres://legal_svc:legal_dev_pw@localhost:5435/civitas_legal"

start_svc admin-service    "$ROOT/services/admin-service"        3022 dist/index.js \
  DATABASE_URL="postgres://admin_svc:admin_dev_pw@localhost:5435/civitas_admin"

start_svc billing-service  "$ROOT/services/billing-service"      3023 dist/index.js \
  DATABASE_URL="postgres://billing_svc:billing_dev_pw@localhost:5435/civitas_billing"

start_svc crm-service      "$ROOT/services/crm-service"          3024 dist/index.js \
  DATABASE_URL="postgres://crm_svc:crm_dev_pw@localhost:5435/civitas_crm"

start_svc inventory-service "$ROOT/services/inventory-service"   3025 dist/index.js \
  DATABASE_URL="postgres://inventory_svc:inventory_dev_pw@localhost:5435/civitas_inventory"

start_svc telephony-service "$ROOT/services/telephony-service"   3026 dist/index.js \
  DATABASE_URL="postgres://telephony_svc:telephony_dev_pw@localhost:5435/civitas_telephony"

start_svc helpdesk-service "$ROOT/services/helpdesk-service"     3027 dist/index.js \
  DATABASE_URL="postgres://helpdesk_svc:helpdesk_dev_pw@localhost:5435/civitas_helpdesk"

start_svc knowledge-service "$ROOT/services/knowledge-service"   3028 dist/index.js \
  DATABASE_URL="postgres://knowledge_svc:knowledge_dev_pw@localhost:5435/civitas_knowledge"

start_svc workflow-service "$ROOT/services/workflow-service"     3029 dist/index.js \
  DATABASE_URL="postgres://workflow_svc:workflow_dev_pw@localhost:5435/civitas_workflow"

# ── CQRS workers (async command consumers + outbox relay) ───────────────────
start_svc finance-worker "$ROOT/services/finance-service" 0 dist/worker.js \
  DATABASE_URL="postgres://finance_svc:finance_dev_pw@localhost:5435/civitas_finance"

start_svc procurement-worker "$ROOT/services/procurement-service" 0 dist/worker.js \
  DATABASE_URL="postgres://procurement_svc:procurement_dev_pw@localhost:5435/civitas_procurement"

start_svc workflow-worker "$ROOT/services/workflow-service" 0 dist/worker.js \
  DATABASE_URL="postgres://workflow_svc:workflow_dev_pw@localhost:5435/civitas_workflow"

start_svc payroll-worker "$ROOT/services/payroll-service" 0 dist/worker.js \
  DATABASE_URL="postgres://payroll_svc:payroll_dev_pw@localhost:5435/civitas_payroll"

start_svc hrms-worker "$ROOT/services/hrms-service" 0 dist/worker.js \
  DATABASE_URL="postgres://hrms_svc:hrms_dev_pw@localhost:5435/civitas_hrms"

start_svc grant-worker "$ROOT/services/grant-service" 0 dist/worker.js \
  DATABASE_URL="postgres://grant_svc:grant_dev_pw@localhost:5435/civitas_grant"

start_svc project-worker "$ROOT/services/project-service" 0 dist/worker.js \
  DATABASE_URL="postgres://project_svc:project_dev_pw@localhost:5435/civitas_project"

start_svc asset-worker "$ROOT/services/asset-service" 0 dist/worker.js \
  DATABASE_URL="postgres://asset_svc:asset_dev_pw@localhost:5435/civitas_asset"

start_svc stock-worker "$ROOT/services/stock-service" 0 dist/worker.js \
  DATABASE_URL="postgres://stock_svc:stock_dev_pw@localhost:5435/civitas_stock"

start_svc queue-service    "$ROOT/services/queue-service"        3030 dist/server.js

start_svc analytics-service "$ROOT/services/analytics-service"  3031 dist/index.js \
  DATABASE_URL="postgres://analytics_svc:analytics_dev_pw@localhost:5435/civitas_analytics"

start_svc location-service "$ROOT/services/location-service"     4012 dist/index.js \
  DATABASE_URL="postgres://location_svc:location_dev_pw@localhost:5435/civitas_location"

# The gateway registry (services/gateway-service/src/registry.ts) routes
# /api/v1/recommendations -> :3040 and /api/v1/ai -> :3041; without these two
# every CRM health / AI chat screen 502s ("Cannot reach upstream service").
start_svc recommendation-service "$ROOT/services/recommendation-service" 3040 dist/index.js \
  DATABASE_URL="postgres://recommendation_svc:recommendation_dev_pw@localhost:5435/civitas_recommendation"

start_svc ai-agent-service "$ROOT/services/ai-agent-service"     3041 dist/index.js \
  DATABASE_URL="postgres://ai_agent_svc:ai_agent_dev_pw@localhost:5435/civitas_ai_agent"

# The gateway registry routes /api/v1/{meeting,court,visitor,inspection} to
# :3033/:3034/:3035/:3037. They were never started here, so every request to them
# answered 502/503 and the L4 API-contract lane (quality-program SQLi / traversal
# probes of these "new surfaces") could not run against a real handler.
start_svc meeting-service  "$ROOT/services/meeting-service"      3033 dist/index.js \
  DATABASE_URL="postgres://meeting_svc:meeting_dev_pw@localhost:5435/civitas_meeting"

start_svc court-service    "$ROOT/services/court-service"        3034 dist/index.js \
  DATABASE_URL="postgres://court_svc:court_dev_pw@localhost:5435/civitas_court"

start_svc visitor-service  "$ROOT/services/visitor-service"      3035 dist/index.js \
  DATABASE_URL="postgres://visitor_svc:visitor_dev_pw@localhost:5435/civitas_visitor"

# inspection-service validates DATABASE_URL, QUEUE_DRIVER, S3_BUCKET_NAME and
# HRMS_SERVICE_URL at boot (same values ecosystem.config.js supplies).
start_svc inspection-service "$ROOT/services/inspection-service" 3037 dist/index.js \
  DATABASE_URL="postgres://inspection_svc:inspection_dev_pw@localhost:5435/civitas_inspection" \
  S3_BUCKET_NAME="${S3_BUCKET_NAME:-civitas-inspection}" \
  S3_ENDPOINT="${S3_ENDPOINT:-http://localhost:4566}" \
  S3_REGION="${S3_REGION:-ap-south-1}" \
  HRMS_SERVICE_URL="http://127.0.0.1:3012"

# ── Gateway (last) ────────────────────────────────────────────────────────────
sleep 3
# gateway-service builds its tenant DB client (createTenantDb) at module load,
# which throws without DATABASE_URL, so the gateway needs its catalogue DB even
# though the proxy path itself does not use it (src/shared/db.ts).
#
# GATEWAY_RATE_LIMIT_TENANT_MAX: the gateway's per-tenant limiter defaults to 200
# requests/minute, which is a production abuse guard. scripts/contract/
# verify-screens.mjs sends ~270 sequential GETs as ONE tenant, so on a stack
# started for verification the last ~60 came back 429 and were counted as screen
# failures. AUTH_RATE_LIMIT_MAX (10/min on /api/identity/*) is raised for the
# same reason: a re-run of the verifier inside one minute tripped it. Both are
# raised for this dev/verification stack only (overridable), never in ecosystem.config.js.
#
# GATEWAY_RATE_LIMIT_USER_MAX: #2539 added a per-USER tier (default 200/min) on
# the /api/* proxy routes. The sweep is one user, so it is the binding bucket now
# (the tenant ceiling above is 1000 by default and no longer the limit that trips):
# without this override ~106 of 294 routes 429. Same dev/verification-only scope.
start_svc gateway-service  "$ROOT/services/gateway-service"      8080 dist/index.js \
  DATABASE_URL="postgres://gateway_svc:gateway_dev_pw@localhost:5435/civitas_gateway" \
  GATEWAY_RATE_LIMIT_TENANT_MAX="${GATEWAY_RATE_LIMIT_TENANT_MAX:-100000}" \
  GATEWAY_RATE_LIMIT_USER_MAX="${GATEWAY_RATE_LIMIT_USER_MAX:-100000}" \
  AUTH_RATE_LIMIT_MAX="${AUTH_RATE_LIMIT_MAX:-100000}"

# ── Health check ──────────────────────────────────────────────────────────────
echo ""
echo "Waiting for gateway /health..."
for i in $(seq 1 30); do
  if curl -sf http://localhost:8080/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo ""
echo "──────────────────────────────────────────────────────────"
printf "%-30s %-8s %s\n" "SERVICE" "PORT" "STATUS"
echo "──────────────────────────────────────────────────────────"

check_svc() {
  local name="$1"
  local port="$2"
  only_filter "$name" || return 0
  local path="${3:-/health}"
  local status
  if curl -sf "http://localhost:${port}${path}" >/dev/null 2>&1; then
    status="UP"
  else
    status="DOWN"
  fi
  printf "%-30s %-8s %s\n" "$name" "$port" "$status"
  if [ "$status" = "DOWN" ]; then
    # Print last few lines of log for debugging
    local logfile="$LOG_DIR/${name}.log"
    if [ -f "$logfile" ]; then
      echo "  [tail] $(tail -3 "$logfile" 2>/dev/null | tr '\n' ' ')"
    fi
  fi
}

check_svc identity-service     3001
check_svc tenant-service       3002
check_svc policy-service       3003
check_svc audit-service        3004
check_svc install-service      3005
check_svc notification-service 3006
check_svc finance-service      3007
check_svc procurement-service  3008
check_svc contract-service     3009
check_svc estab-service        3010
check_svc stock-service        3011
check_svc hrms-service         3012
check_svc payroll-service      3013
check_svc project-service      3014
check_svc asset-service        3015
check_svc report-service       3016
check_svc plugin-service       3017
check_svc theme-service        3018
check_svc grant-service        3019
check_svc citizen-service      3020
check_svc legal-service        3021
check_svc admin-service        3022
check_svc billing-service      3023
check_svc crm-service          3024
check_svc inventory-service    3025
check_svc telephony-service    3026
check_svc helpdesk-service     3027
check_svc knowledge-service    3028
check_svc workflow-service     3029
check_svc queue-service        3030
check_svc analytics-service    3031
check_svc location-service     4012
check_svc recommendation-service 3040
check_svc ai-agent-service       3041
check_svc meeting-service        3033
check_svc court-service          3034
check_svc visitor-service        3035
check_svc inspection-service     3037
check_svc gateway-service      8080

echo "──────────────────────────────────────────────────────────"
echo "Logs: $LOG_DIR/"
echo "Stop: bash scripts/dev/stop-stack.sh"
