---
title: "CivitasOne Suite — Database Schema"
doc_type: reference
status: draft
owner: Platform Docs
segments: []
version: 0.2.0
last_updated: 2026-12-01
grounded_in:
  - ecosystem.config.js
  - services/*/src/**/*.ts (Drizzle pgSchema / .table declarations)
  - services/*/migrations/*.sql
  - scripts/docs/generate-db-schema.mjs
  - packages/outbox/src/index.ts
---

# CivitasOne Suite — Database Schema

> **Auto-generated** by `scripts/docs/generate-db-schema.mjs` from origin/main @ `454909e25`. Do not hand-edit Parts 1–2; edit `docs/DATABASE-SCHEMA.curated.md` for Part 3 prose and re-run `node scripts/docs/generate-db-schema.mjs > docs/DATABASE-SCHEMA.md`.
>
> PostgreSQL 16 · Drizzle ORM · database-per-service. **66 service databases** named `civitas_<service>` across **67 service directories**; `queue` declares no database. 1388 Drizzle tables parsed; 1733 migration files.

---

## 1. Database Inventory

Derived from `ecosystem.config.js` (`svc(name, port, role, db)` / `worker(name, role, db)` entries). A service is listed as owning a DB when ecosystem.config.js declares a `civitas_*` database for it.

| # | Service | Port | Database | DB role | Drizzle tables | Migrations |
|---|---|---|---|---|---|---|
| 1 | admin | 3022 | `civitas_admin` | `admin_svc` | 73 | 63 |
| 2 | advertisement | 3073 | `civitas_advertisement` | `advertisement_svc` | 5 | 7 |
| 3 | ai-agent | 3041 | `civitas_ai_agent` | `ai_agent_svc` | 13 | 4 |
| 4 | analytics | 3031 | `civitas_analytics` | `analytics_svc` | 9 | 22 |
| 5 | animal | 3082 | `civitas_animal` | `animal_svc` | 3 | 3 |
| 6 | asset | 3015 | `civitas_asset` | `asset_svc` | 42 | 43 |
| 7 | audit | 3004 | `civitas_audit` | `audit_svc` | 27 | 41 |
| 8 | billing | 3023 | `civitas_billing` | `billing_svc` | 20 | 26 |
| 9 | building | 3071 | `civitas_building` | `building_svc` | 5 | 6 |
| 10 | catalogue | 3044 | `civitas_catalogue` | `catalogue_svc` | 14 | 9 |
| 11 | cdp | 3047 | `civitas_cdp` | `cdp_svc` | 15 | 12 |
| 12 | citizen | 3020 | `civitas_citizen` | `citizen_svc` | 47 | 49 |
| 13 | contract | 3009 | `civitas_contract` | `contract_svc` | 16 | 24 |
| 14 | court | 3034 | `civitas_court` | `court_svc` | 22 | 21 |
| 15 | crematorium | 3083 | `civitas_crematorium` | `crematorium_svc` | 3 | 3 |
| 16 | crm | 3024 | `civitas_crm` | `crm_svc` | 26 | 125 |
| 17 | document | 3049 | `civitas_document` | `document_svc` | 14 | 9 |
| 18 | drainage | 3080 | `civitas_drainage` | `drainage_svc` | 3 | 3 |
| 19 | estab | 3010 | `civitas_estab` | `estab_svc` | 66 | 62 |
| 20 | event | 3076 | `civitas_event` | `event_svc` | 4 | 3 |
| 21 | field | 3046 | `civitas_field` | `field_svc` | 4 | 3 |
| 22 | finance | 3007 | `civitas_finance` | `finance_svc` | 85 | 136 |
| 23 | fire | 3072 | `civitas_fire` | `fire_svc` | 4 | 4 |
| 24 | gateway | 8080 (default in src/index.ts) | `civitas_gateway` | `gateway_svc` | 2 | 3 |
| 25 | grant | 3019 | `civitas_grant` | `grant_svc` | 17 | 17 |
| 26 | helpdesk | 3027 | `civitas_helpdesk` | `helpdesk_svc` | 30 | 43 |
| 27 | hrms | 3012 | `civitas_hrms` | `hrms_svc` | 184 | 196 |
| 28 | identity | 3001 | `civitas_identity` | `identity_svc` | 23 | 34 |
| 29 | inspection | 3037 | `civitas_inspection` | `inspection_svc` | 48 | 35 |
| 30 | install | 3005 | `civitas_install` | `install_svc` | 6 | 18 |
| 31 | inventory | 3025 | `civitas_inventory` | `inventory_svc` | 23 | 27 |
| 32 | journey | 3045 | `civitas_journey` | `journey_svc` | 4 | 7 |
| 33 | knowledge | 3028 | `civitas_knowledge` | `knowledge_svc` | 11 | 19 |
| 34 | legal | 3021 | `civitas_legal` | `legal_svc` | 30 | 38 |
| 35 | location | 4012 | `civitas_location` | `location_svc` | 20 | 30 |
| 36 | loyalty | 3048 | `civitas_loyalty` | `loyalty_svc` | 6 | 6 |
| 37 | market | 3085 | `civitas_market` | `market_svc` | 4 | 4 |
| 38 | meeting | 3033 | `civitas_meeting` | `meeting_svc` | 24 | 18 |
| 39 | metadata | 3039 | `civitas_metadata` | `metadata_svc` | 16 | 7 |
| 40 | ml | 3032 | `civitas_ml` | `ml_svc` | 5 | 2 |
| 41 | notification | 3006 | `civitas_notification` | `notification_svc` | 44 | 54 |
| 42 | parking | 3084 | `civitas_parking` | `parking_svc` | 4 | 3 |
| 43 | parks | 3081 | `civitas_parks` | `parks_svc` | 4 | 3 |
| 44 | payroll | 3013 | `civitas_payroll` | `payroll_svc` | 40 | 96 |
| 45 | plugin | 3017 | `civitas_plugin` | `plugin_svc` | 7 | 18 |
| 46 | policy | 3003 | `civitas_policy` | `policy_svc` | 9 | 15 |
| 47 | procurement | 3008 | `civitas_procurement` | `procurement_svc` | 38 | 54 |
| 48 | project | 3014 | `civitas_project` | `project_svc` | 19 | 28 |
| 49 | recommendation | 3040 | `civitas_recommendation` | `recommendation_svc` | 10 | 9 |
| 50 | refund | 3077 | `civitas_refund` | `refund_svc` | 3 | 4 |
| 51 | report | 3016 | `civitas_report` | `report_svc` | 4 | 21 |
| 52 | revenue | 3038 | `civitas_revenue` | `revenue_svc` | 25 | 25 |
| 53 | roadcut | 3075 | `civitas_roadcut` | `roadcut_svc` | 4 | 4 |
| 54 | sewerage | 3078 | `civitas_sewerage` | `sewerage_svc` | 6 | 6 |
| 55 | shop | 3060 | `civitas_shop` | `shop_svc` | 6 | 5 |
| 56 | smarttransfer | 3086 | `civitas_smarttransfer` | `smarttransfer_svc` | 12 | 2 |
| 57 | stock | 3011 | `civitas_stock` | `stock_svc` | 11 | 13 |
| 58 | swm | 3079 | `civitas_swm` | `swm_svc` | 5 | 6 |
| 59 | telephony | 3026 | `civitas_telephony` | `telephony_svc` | 10 | 21 |
| 60 | tenant | 3002 | `civitas_tenant` | `tenant_svc` | 24 | 35 |
| 61 | theme | 3018 | `civitas_theme` | `theme_svc` | 6 | 17 |
| 62 | trade | 3070 | `civitas_trade` | `trade_svc` | 7 | 6 |
| 63 | vendor | 3074 | `civitas_vendor` | `vendor_svc` | 4 | 4 |
| 64 | visitor | 3035 | `civitas_visitor` | `visitor_svc` | 28 | 19 |
| 65 | workflow | 3029 | `civitas_workflow` | `workflow_svc` | 34 | 51 |
| 66 | works | 3036 | `civitas_works` | `works_svc` | 51 | 32 |

### Services with no database

| Service | Port | Evidence | Drizzle tables | Migrations |
|---|---|---|---|---|
| queue | — | no `svc()`/`worker()` DB entry in ecosystem.config.js; no migrations dir | 0 | 0 |

⚠ ASSUMPTION: "no database" means ecosystem.config.js declares none and no migrations exist. `queue` is described in earlier revisions as an embedded library; this generator only verifies the absence of a DB declaration, not its runtime topology.

Every service database additionally carries the infrastructure schemas `_outbox` and `_inbox` (see Part 3, "Common infra tables"); those are created by SQL migrations, not Drizzle table declarations, and are **not** counted in the Drizzle table totals above.

---

## 2. Table Catalogue (parsed from Drizzle schema)

Each table below was matched as `<pgSchema var>.table("name", {...})` or `pgTable("name", ...)` in the service's `src/`. "Cols" is the count of column declarations parsed (column names/types: see the source file). Where a table is also created or altered by SQL migrations, the migrations in `services/<svc>/migrations/` remain the DDL authority; Drizzle declarations can lag or lead them (⚠ ASSUMPTION: no automated drift check was run by this generator).

### admin — `civitas_admin`

73 tables in 25 schema(s): `admin`, `api_keys`, `backup`, `central_config`, `change`, `composition`, `config`, `custom_domains`, `data_export`, `dept_template`, `feature_flags`, `health`, `identity_providers`, `integration_ops`, `integration_settings`, `lead_ingestion`, `org_hierarchy_levels`, `platform_integrations`, `sandbox`, `scheduled_jobs`, `support`, `tenant_settings`, `tenants`, `uploads`, `webhooks`.

| Schema.table | Cols | Source |
|---|---|---|
| `admin.compliance_controls` | 14 | `src/modules/security-compliance/schema.ts` |
| `admin.control_evidence` | 8 | `src/modules/security-compliance/schema.ts` |
| `admin.sec_breach_notifications` | 14 | `src/modules/security-incident/schema.ts` |
| `admin.sec_incident_timeline` | 8 | `src/modules/security-incident/schema.ts` |
| `admin.sec_incidents` | 23 | `src/modules/security-incident/schema.ts` |
| `admin.security_incidents` | 12 | `src/modules/security-compliance/schema.ts` |
| `admin.vapt_scans` | 14 | `src/modules/security-compliance/schema.ts` |
| `api_keys.admin_api_keys` | 14 | `src/modules/api-keys/schema.ts` |
| `backup.admin_backup_runs` | 12 | `src/modules/backup/schema.ts` |
| `backup.admin_backup_schedules` | 9 | `src/modules/backup/schema.ts` |
| `central_config.config_change_requests` | 20 | `src/modules/central-config/schema.ts` |
| `central_config.config_entries` | 13 | `src/modules/central-config/schema.ts` |
| `central_config.config_versions` | 11 | `src/modules/central-config/schema.ts` |
| `change.change_audit` | 9 | `src/modules/change/schema.ts` |
| `change.change_freezes` | 11 | `src/modules/change/schema.ts` |
| `change.change_requests` | 24 | `src/modules/change/schema.ts` |
| `composition.module_bundle` | 5 | `src/modules/composition/schema.ts` |
| `composition.module_registry` | 10 | `src/modules/composition/schema.ts` |
| `composition.org_profile` | 9 | `src/modules/composition/schema.ts` |
| `composition.plan_apply_requests` | 14 | `src/modules/composition/schema.ts` |
| `composition.tenant_enforcement_mode` | 4 | `src/modules/composition/schema.ts` |
| `composition.tenant_entitlement` | 6 | `src/modules/composition/schema.ts` |
| `composition.tenant_profile` | 5 | `src/modules/composition/schema.ts` |
| `config.admin_editions` | 9 | `src/modules/config/schema.ts` |
| `config.admin_feature_flags` | 10 | `src/modules/config/schema.ts` |
| `config.admin_module_configs` | 9 | `src/modules/config/schema.ts` |
| `config.config_artefacts` | 12 | `src/modules/config/artefact-schema.ts` |
| `config.config_env_state` | 13 | `src/modules/config/artefact-schema.ts` |
| `config.config_promotions` | 18 | `src/modules/config/artefact-schema.ts` |
| `custom_domains.custom_domains` | 14 | `src/modules/custom-domains/schema.ts` |
| `data_export.export_requests` | 18 | `src/modules/data-export/schema.ts` |
| `dept_template.department_instantiations` | 13 | `src/modules/dept-templates/schema.ts` |
| `dept_template.department_templates` | 13 | `src/modules/dept-templates/schema.ts` |
| `feature_flags.feature_flags` | 16 | `src/modules/feature-flags/schema.ts` |
| `health.admin_health_snapshots` | 10 | `src/modules/health/schema.ts` |
| `health.api_metrics_minute` | 10 | `src/modules/api-monitoring/schema.ts` |
| `health.api_metrics_settings` | 5 | `src/modules/api-monitoring/schema.ts` |
| `health.mobile_screen_renders` | 14 | `src/modules/health/mobile-schema.ts` |
| `health.mobile_telemetry_events` | 17 | `src/modules/health/mobile-schema.ts` |
| `identity_providers.providers` | 18 | `src/modules/identity-providers/schema.ts` |
| `integration_ops.dead_letter` | 18 | `src/modules/integration-ops/schema.ts` |
| `integration_ops.dead_letter_action` | 7 | `src/modules/integration-ops/schema.ts` |
| `integration_settings.integration_setting_changes` | 19 | `src/modules/integration-settings/schema.ts` |
| `integration_settings.integration_settings` | 17 | `src/modules/integration-settings/schema.ts` |
| `lead_ingestion.sftp_ingested_files` | 9 | `src/modules/lead-ingestion/schema.ts` |
| `lead_ingestion.sftp_ingestion_runs` | 14 | `src/modules/lead-ingestion/schema.ts` |
| `org_hierarchy_levels.org_hierarchy_levels` | 11 | `src/modules/org-hierarchy-levels/schema.ts` |
| `platform_integrations.policy_change_requests` | 9 | `src/modules/platform-integrations/schema.ts` |
| `platform_integrations.production_switch_requests` | 13 | `src/modules/platform-integrations/schema.ts` |
| `platform_integrations.providers` | 18 | `src/modules/platform-integrations/schema.ts` |
| `platform_integrations.tenant_integration_settings` | 5 | `src/modules/platform-integrations/schema.ts` |
| `platform_integrations.tenant_integrations` | 18 | `src/modules/platform-integrations/schema.ts` |
| `sandbox.masking_rules` | 12 | `src/modules/sandbox/schema.ts` |
| `sandbox.refresh_jobs` | 21 | `src/modules/sandbox/schema.ts` |
| `sandbox.refresh_masked_fields` | 12 | `src/modules/sandbox/schema.ts` |
| `sandbox.sandbox_environments` | 14 | `src/modules/sandbox/schema.ts` |
| `scheduled_jobs.job_execution_history` | 9 | `src/modules/scheduled-jobs/schema.ts` |
| `scheduled_jobs.scheduled_jobs` | 18 | `src/modules/scheduled-jobs/schema.ts` |
| `support.admin_break_glass_log` | 15 | `src/modules/support/schema.ts` |
| `support.admin_data_corrections` | 17 | `src/modules/support/schema.ts` |
| `support.admin_support_tickets` | 10 | `src/modules/support/schema.ts` |
| `tenant_settings.settings_sections` | 8 | `src/modules/tenant-settings/schema.ts` |
| `tenant_settings.tenant_logos` | 8 | `src/modules/tenant-settings/schema.ts` |
| `tenants.admin_tenants` | 14 | `src/modules/tenants/schema.ts` |
| `tenants.onboarding_requests` | 14 | `src/modules/platform-ops/schema.ts` |
| `tenants.tenant_lifecycle_approvals` | 7 | `src/modules/tenants/schema.ts` |
| `tenants.tenant_lifecycle_requests` | 22 | `src/modules/tenants/schema.ts` |
| `uploads.document_requirements` | 11 | `src/modules/uploads/doc-schema.ts` |
| `uploads.document_types` | 15 | `src/modules/uploads/doc-schema.ts` |
| `uploads.documents` | 16 | `src/modules/uploads/doc-schema.ts` |
| `webhooks.secret_rotations` | 11 | `src/modules/webhooks/schema.ts` |
| `webhooks.webhook_deliveries` | 18 | `src/modules/webhooks/schema.ts` |
| `webhooks.webhooks` | 14 | `src/modules/webhooks/schema.ts` |

### advertisement — `civitas_advertisement`

5 tables in 4 schema(s): `adv_applications`, `adv_approvals`, `adv_enforcement`, `adv_permits`.

| Schema.table | Cols | Source |
|---|---|---|
| `adv_applications.adv_applications` | 21 | `src/modules/applications/schema.ts` |
| `adv_approvals.adv_scrutiny_records` | 13 | `src/modules/approvals/schema.ts` |
| `adv_enforcement.adv_violations` | 24 | `src/modules/enforcement/schema.ts` |
| `adv_permits.adv_permits` | 20 | `src/modules/permits/schema.ts` |
| `adv_permits.adv_renewals` | 14 | `src/modules/permits/schema.ts` |

### ai-agent — `civitas_ai_agent`

13 tables in 1 schema(s): `ai_agent`.

| Schema.table | Cols | Source |
|---|---|---|
| `ai_agent.agent_authoring_definitions` | 14 | `src/modules/authoring/schema.ts` |
| `ai_agent.agent_definitions` | 11 | `src/modules/agents/schema.ts` |
| `ai_agent.ai_audit_log` | 12 | `src/modules/governance/schema.ts` |
| `ai_agent.conversations` | 18 | `src/modules/chat/schema.ts` |
| `ai_agent.copilot_turns` | 14 | `src/modules/copilot/schema.ts` |
| `ai_agent.guardrail_rules` | 13 | `src/modules/guardrails/schema.ts` |
| `ai_agent.interaction_quality` | 16 | `src/modules/governance/quality-schema.ts` |
| `ai_agent.messages` | 10 | `src/modules/chat/schema.ts` |
| `ai_agent.orchestration_hops` | 9 | `src/modules/agents/orchestration-schema.ts` |
| `ai_agent.orchestrations` | 16 | `src/modules/agents/orchestration-schema.ts` |
| `ai_agent.protocol_registrations` | 11 | `src/modules/protocols/schema.ts` |
| `ai_agent.react_steps` | 18 | `src/modules/tools/schema.ts` |
| `ai_agent.tool_definitions` | 13 | `src/modules/tools/schema.ts` |

### analytics — `civitas_analytics`

9 tables in 1 schema(s): `analytics`.

| Schema.table | Cols | Source |
|---|---|---|
| `analytics.dashboard_shares` | 7 | `src/modules/dashboards/schema.ts` |
| `analytics.dashboard_widgets` | 12 | `src/modules/dashboards/schema.ts` |
| `analytics.dashboards` | 13 | `src/modules/dashboards/schema.ts` |
| `analytics.export_jobs` | 15 | `src/modules/exports/schema.ts` |
| `analytics.fact_events` | 13 | `src/modules/facts/schema.ts` |
| `analytics.query_runs` | 15 | `src/modules/queries/schema.ts` |
| `analytics.saved_metrics` | 10 | `src/modules/metrics/schema.ts` |
| `analytics.scheduled_exports` | 14 | `src/modules/exports/scheduled-schema.ts` |
| `analytics.scheduled_queries` | 12 | `src/modules/queries/schema.ts` |

### animal — `civitas_animal`

3 tables in 1 schema(s): `animal`.

| Schema.table | Cols | Source |
|---|---|---|
| `animal.animal_complaints` | 20 | `src/modules/complaints/schema.ts` |
| `animal.animal_operations` | 17 | `src/modules/operations/schema.ts` |
| `animal.animal_registrations` | 24 | `src/modules/registration/schema.ts` |

### asset — `civitas_asset`

42 tables in 11 schema(s): `asset`, `depreciation`, `enterprise`, `insurance`, `lifecycle`, `maintenance`, `register`, `streetlight`, `water_connections`, `water_metering`, `water_tanker`.

| Schema.table | Cols | Source |
|---|---|---|
| `asset.fleet_device_telemetry` | 13 | `src/modules/fleet/schema.ts` |
| `asset.fleet_devices` | 12 | `src/modules/fleet/schema.ts` |
| `asset.fleet_maintenance` | 13 | `src/modules/fleet/schema.ts` |
| `asset.fleet_vehicles` | 19 | `src/modules/fleet/schema.ts` |
| `depreciation.asset_dep_entries` | 16 | `src/modules/depreciation/schema.ts` |
| `depreciation.asset_dep_schedules` | 18 | `src/modules/depreciation/schema.ts` |
| `enterprise.asset_impairments` | 11 | `src/modules/enterprise/schema.ts` |
| `enterprise.asset_leases` | 22 | `src/modules/enterprise/schema.ts` |
| `enterprise.asset_scan_log` | 7 | `src/modules/enterprise/schema.ts` |
| `enterprise.asset_setting_requests` | 11 | `src/modules/enterprise/schema.ts` |
| `enterprise.asset_settings` | 17 | `src/modules/enterprise/schema.ts` |
| `enterprise.functional_locations` | 11 | `src/modules/enterprise/schema.ts` |
| `enterprise.lease_schedule_rows` | 11 | `src/modules/enterprise/schema.ts` |
| `enterprise.project_auc` | 24 | `src/modules/enterprise/schema.ts` |
| `enterprise.spare_parts` | 9 | `src/modules/enterprise/schema.ts` |
| `insurance.asset_claims` | 16 | `src/modules/insurance/schema.ts` |
| `insurance.asset_policies` | 17 | `src/modules/insurance/schema.ts` |
| `lifecycle.asset_acquisitions` | 15 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.asset_auctions` | 19 | `src/modules/condemnation/schema.ts` |
| `lifecycle.asset_disposals` | 14 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.asset_transfers` | 12 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.condemnation_recommendations` | 18 | `src/modules/condemnation/schema.ts` |
| `lifecycle.condemnation_surveys` | 18 | `src/modules/condemnation/schema.ts` |
| `lifecycle.inter_org_transfers` | 9 | `src/modules/enterprise/repo.ts` |
| `lifecycle.pending_disposals` | 11 | `src/modules/enterprise/repo.ts` |
| `lifecycle.physical_verification_items` | 8 | `src/modules/verification/schema.ts` |
| `lifecycle.physical_verifications` | 15 | `src/modules/verification/schema.ts` |
| `lifecycle.writeoff_approvals` | 9 | `src/modules/verification/schema.ts` |
| `maintenance.asset_maintenance_plans` | 17 | `src/modules/maintenance/schema.ts` |
| `maintenance.asset_meter_readings` | 11 | `src/modules/maintenance/schema.ts` |
| `maintenance.asset_work_orders` | 19 | `src/modules/maintenance/schema.ts` |
| `register.asset_assets` | 33 | `src/modules/register/schema.ts` |
| `register.asset_categories` | 12 | `src/modules/register/schema.ts` |
| `streetlight.asset_streetlight_faults` | 18 | `src/modules/streetlight/schema.ts` |
| `streetlight.asset_streetlight_requests` | 15 | `src/modules/streetlight/schema.ts` |
| `streetlight.asset_streetlights` | 15 | `src/modules/streetlight/schema.ts` |
| `water_connections.asset_water_applications` | 22 | `src/modules/water-connections/schema.ts` |
| `water_connections.asset_water_connections` | 16 | `src/modules/water-connections/schema.ts` |
| `water_metering.asset_water_bills` | 21 | `src/modules/water-metering/schema.ts` |
| `water_metering.asset_water_meter_readings` | 16 | `src/modules/water-metering/schema.ts` |
| `water_metering.asset_water_service_requests` | 14 | `src/modules/water-metering/schema.ts` |
| `water_tanker.asset_water_tanker_bookings` | 23 | `src/modules/water-tanker/schema.ts` |

### audit — `civitas_audit`

27 tables in 9 schema(s): `compliance`, `events`, `exports`, `investigation`, `observation`, `para`, `plan`, `risk`, `vigilance`.

| Schema.table | Cols | Source |
|---|---|---|
| `compliance.audit_checklists` | 12 | `src/modules/compliance/schema.ts` |
| `compliance.audit_compliance_reports` | 13 | `src/modules/compliance/schema.ts` |
| `compliance.audit_pending_register` | 12 | `src/modules/compliance/schema.ts` |
| `events.events` | 20 | `src/modules/events/schema.ts` |
| `exports.download_redemptions` | 5 | `src/modules/exports/schema.ts` |
| `exports.exports` | 24 | `src/modules/exports/schema.ts` |
| `investigation.investigations` | 16 | `src/modules/investigation/schema.ts` |
| `observation.audit_observation_replies` | 13 | `src/modules/observation/schema.ts` |
| `observation.audit_observations` | 16 | `src/modules/observation/schema.ts` |
| `observation.audit_working_papers` | 10 | `src/modules/observation/schema.ts` |
| `para.audit_dept_responses` | 10 | `src/modules/para/schema.ts` |
| `para.audit_para_status_history` | 8 | `src/modules/para/schema.ts` |
| `para.audit_paras` | 17 | `src/modules/para/schema.ts` |
| `plan.audit_plan_items` | 14 | `src/modules/plan/schema.ts` |
| `plan.audit_plans` | 15 | `src/modules/plan/schema.ts` |
| `plan.audit_teams` | 10 | `src/modules/plan/schema.ts` |
| `risk.audit_plan_risks` | 6 | `src/modules/risk/schema.ts` |
| `risk.audit_risks` | 18 | `src/modules/risk/schema.ts` |
| `risk.risk_acceptances` | 14 | `src/modules/risk-register/schema.ts` |
| `risk.risk_control_tests` | 9 | `src/modules/risk-register/schema.ts` |
| `risk.risk_controls` | 14 | `src/modules/risk-register/schema.ts` |
| `risk.risk_incidents` | 11 | `src/modules/risk-register/schema.ts` |
| `risk.risk_mitigation_plans` | 12 | `src/modules/risk-register/schema.ts` |
| `risk.risk_reviews` | 10 | `src/modules/risk-register/schema.ts` |
| `vigilance.vigilance_actions` | 13 | `src/modules/vigilance/schema.ts` |
| `vigilance.vigilance_cases` | 20 | `src/modules/vigilance/schema.ts` |
| `vigilance.vigilance_evidence` | 10 | `src/modules/vigilance/schema.ts` |

### billing — `civitas_billing`

20 tables in 7 schema(s): `einvoice`, `invoices`, `payments`, `plans`, `revenue`, `subscriptions`, `usage`.

| Schema.table | Cols | Source |
|---|---|---|
| `einvoice.billing_einvoice_requests` | 17 | `src/modules/einvoice/schema.ts` |
| `invoices.billing_gstn_returns` | 17 | `src/modules/gstn/schema.ts` |
| `invoices.billing_invoice_approvals` | 15 | `src/modules/invoices/schema.ts` |
| `invoices.billing_invoice_items` | 14 | `src/modules/invoices/schema.ts` |
| `invoices.billing_invoice_reminders` | 7 | `src/modules/invoice-ops/schema.ts` |
| `invoices.billing_invoice_series` | 4 | `src/modules/invoices/schema.ts` |
| `invoices.billing_invoices` | 28 | `src/modules/invoices/schema.ts` |
| `invoices.billing_offline_payments` | 19 | `src/modules/invoice-ops/schema.ts` |
| `invoices.billing_setting_requests` | 12 | `src/modules/invoice-ops/schema.ts` |
| `invoices.billing_settings` | 6 | `src/modules/invoice-ops/schema.ts` |
| `payments.billing_gateway_txns` | 11 | `src/modules/payments/schema.ts` |
| `payments.billing_payments` | 15 | `src/modules/payments/schema.ts` |
| `plans.billing_plan_features` | 10 | `src/modules/plans/schema.ts` |
| `plans.billing_plans` | 14 | `src/modules/plans/schema.ts` |
| `revenue.revenue_accruals` | 6 | `src/modules/revenue/schema.ts` |
| `revenue.revenue_ledger` | 15 | `src/modules/revenue/schema.ts` |
| `subscriptions.billing_subscriptions` | 11 | `src/modules/subscriptions/schema.ts` |
| `subscriptions.billing_trials` | 10 | `src/modules/subscriptions/schema.ts` |
| `usage.billing_usage_aggregates` | 10 | `src/modules/usage/schema.ts` |
| `usage.billing_usage_events` | 11 | `src/modules/usage/schema.ts` |

### building — `civitas_building`

5 tables in 1 schema(s): `building`.

| Schema.table | Cols | Source |
|---|---|---|
| `building.building_applications` | 25 | `src/modules/applications/schema.ts` |
| `building.building_certificates` | 13 | `src/modules/lifecycle/schema.ts` |
| `building.building_permits` | 18 | `src/modules/permits/schema.ts` |
| `building.building_renewals` | 18 | `src/modules/lifecycle/schema.ts` |
| `building.building_scrutiny` | 15 | `src/modules/scrutiny/schema.ts` |

### catalogue — `civitas_catalogue`

14 tables in 1 schema(s): `catalogue`.

| Schema.table | Cols | Source |
|---|---|---|
| `catalogue.bundle_approvals` | 14 | `src/modules/products/governance-schema.ts` |
| `catalogue.bundles` | 12 | `src/modules/bundles/schema.ts` |
| `catalogue.cross_sell_rules` | 11 | `src/modules/products/governance-schema.ts` |
| `catalogue.eligibility_rules` | 11 | `src/modules/eligibility/schema.ts` |
| `catalogue.price_book_entries` | 11 | `src/modules/price-books/schema.ts` |
| `catalogue.price_books` | 14 | `src/modules/price-books/schema.ts` |
| `catalogue.product_availability` | 12 | `src/modules/products/schema.ts` |
| `catalogue.product_availability_v2` | 14 | `src/modules/products/governance-schema.ts` |
| `catalogue.product_lifecycle` | 8 | `src/modules/products/governance-schema.ts` |
| `catalogue.product_versions` | 18 | `src/modules/products/governance-schema.ts` |
| `catalogue.products` | 19 | `src/modules/products/schema.ts` |
| `catalogue.rate_change_requests` | 18 | `src/modules/rates/change-request-schema.ts` |
| `catalogue.rates` | 15 | `src/modules/rates/schema.ts` |
| `catalogue.regulatory_metadata` | 15 | `src/modules/products/governance-schema.ts` |

### cdp — `civitas_cdp`

15 tables in 1 schema(s): `cdp`.

| Schema.table | Cols | Source |
|---|---|---|
| `cdp.activations` | 9 | `src/modules/activations/schema.ts` |
| `cdp.anonymous_visitors` | 18 | `src/modules/identity/schema.ts` |
| `cdp.device_tokens` | 7 | `src/modules/identity/schema.ts` |
| `cdp.dsar_requests` | 9 | `src/modules/dsar/schema.ts` |
| `cdp.event_store` | 10 | `src/modules/events/schema.ts` |
| `cdp.event_taxonomy` | 11 | `src/modules/events/schema.ts` |
| `cdp.event_taxonomy_versions` | 14 | `src/modules/events/schema.ts` |
| `cdp.identity_graph` | 10 | `src/modules/identity/schema.ts` |
| `cdp.merge_queue` | 14 | `src/modules/steward/schema.ts` |
| `cdp.profile_name_keys` | 10 | `src/modules/identity/schema.ts` |
| `cdp.profile_scores` | 8 | `src/modules/profiles/schema.ts` |
| `cdp.profile_templates` | 14 | `src/modules/profiles/schema.ts` |
| `cdp.profiles` | 11 | `src/modules/profiles/schema.ts` |
| `cdp.segment_memberships` | 7 | `src/modules/segments/schema.ts` |
| `cdp.segments` | 14 | `src/modules/segments/schema.ts` |

### citizen — `civitas_citizen`

47 tables in 17 schema(s): `analytics`, `appeal`, `application`, `catalogue`, `citizen`, `discovery`, `documents`, `eligibility`, `engagement`, `fee`, `grievance`, `helpdesk`, `issuance`, `packs`, `portal`, `requests`, `rti`.

| Schema.table | Cols | Source |
|---|---|---|
| `analytics.citizen_delivery_metrics` | 13 | `src/modules/analytics/schema.ts` |
| `analytics.citizen_sla_configs` | 9 | `src/modules/analytics/schema.ts` |
| `appeal.appeals` | 26 | `src/modules/appeal/schema.ts` |
| `appeal.hearings` | 12 | `src/modules/appeal/schema.ts` |
| `application.application_drafts` | 17 | `src/modules/application/schema.ts` |
| `application.citizen_app_documents` | 16 | `src/modules/application/schema.ts` |
| `application.citizen_applications` | 18 | `src/modules/application/schema.ts` |
| `application.citizen_status_history` | 11 | `src/modules/application/schema.ts` |
| `catalogue.service_definitions` | 43 | `src/modules/catalogue/schema.ts` |
| `citizen.sla_rules` | 11 | `src/modules/sla-rules/schema.ts` |
| `discovery.consents` | 12 | `src/modules/discovery/schema.ts` |
| `discovery.matches` | 14 | `src/modules/discovery/schema.ts` |
| `documents.digilocker_consents` | 16 | `src/modules/documents/schema.ts` |
| `documents.digilocker_oauth_states` | 15 | `src/modules/documents/schema.ts` |
| `documents.submissions` | 22 | `src/modules/documents/schema.ts` |
| `eligibility.evaluations` | 18 | `src/modules/eligibility/schema.ts` |
| `eligibility.rule_sets` | 15 | `src/modules/eligibility/schema.ts` |
| `engagement.citizen_alerts` | 14 | `src/modules/engagement/schema.ts` |
| `engagement.citizen_notices` | 16 | `src/modules/engagement/schema.ts` |
| `engagement.citizen_survey_responses` | 7 | `src/modules/engagement/schema.ts` |
| `engagement.citizen_surveys` | 14 | `src/modules/engagement/schema.ts` |
| `fee.payments` | 19 | `src/modules/fee-payment/schema.ts` |
| `fee.receipt_counters` | 4 | `src/modules/fee-payment/schema.ts` |
| `fee.refunds` | 14 | `src/modules/fee-payment/schema.ts` |
| `fee.schedules` | 14 | `src/modules/fee-payment/schema.ts` |
| `grievance.citizen_escalations` | 12 | `src/modules/grievance/schema.ts` |
| `grievance.citizen_grievance_actions` | 11 | `src/modules/grievance/schema.ts` |
| `grievance.citizen_grievances` | 19 | `src/modules/grievance/schema.ts` |
| `helpdesk.citizen_ticket_notes` | 11 | `src/modules/helpdesk/schema.ts` |
| `helpdesk.citizen_tickets` | 20 | `src/modules/helpdesk/schema.ts` |
| `helpdesk.ticket_escalations` | 7 | `src/modules/helpdesk/schema.ts` |
| `issuance.certificate_events` | 10 | `src/modules/issuance/schema.ts` |
| `issuance.certificates` | 23 | `src/modules/issuance/schema.ts` |
| `issuance.counters` | 5 | `src/modules/issuance/schema.ts` |
| `packs.domain_packs` | 16 | `src/modules/packs/schema.ts` |
| `packs.sandbox_test_runs` | 9 | `src/modules/sandbox-test/schema.ts` |
| `packs.service_packs` | 24 | `src/modules/packs/schema.ts` |
| `portal.citizen_profiles` | 13 | `src/modules/portal/schema.ts` |
| `portal.citizen_service_categories` | 9 | `src/modules/portal/schema.ts` |
| `portal.citizen_services` | 13 | `src/modules/portal/schema.ts` |
| `requests.citizen_request_status_history` | 8 | `src/modules/requests/schema.ts` |
| `requests.citizen_requests` | 15 | `src/modules/requests/schema.ts` |
| `rti.citizen_rti_appeals` | 16 | `src/modules/rti/schema.ts` |
| `rti.citizen_rti_requests` | 14 | `src/modules/rti/schema.ts` |
| `rti.citizen_rti_responses` | 11 | `src/modules/rti/schema.ts` |
| `rti.citizen_rti_transfers` | 12 | `src/modules/rti/schema.ts` |
| `rti.cpio_directory` | 15 | `src/modules/cpio/schema.ts` |

### contract — `civitas_contract`

16 tables in 9 schema(s): `approvals`, `clauses`, `contracts`, `esign`, `obligations`, `rate`, `renewals`, `templates`, `versions`.

| Schema.table | Cols | Source |
|---|---|---|
| `approvals.contract_approval_levels` | 11 | `src/modules/approvals/schema.ts` |
| `clauses.contract_clause_library` | 13 | `src/modules/clauses/schema.ts` |
| `contracts.contract_amendments` | 13 | `src/modules/contracts/schema.ts` |
| `contracts.contract_contracts` | 17 | `src/modules/contracts/schema.ts` |
| `contracts.contract_milestones` | 16 | `src/modules/contracts/schema.ts` |
| `contracts.contract_performance_bonds` | 17 | `src/modules/contracts/schema.ts` |
| `esign.contract_esign_routes` | 12 | `src/modules/esign/schema.ts` |
| `obligations.contract_obligation_reminders` | 8 | `src/modules/obligations/schema.ts` |
| `obligations.contract_obligations` | 13 | `src/modules/obligations/schema.ts` |
| `rate.contract_rate_contracts` | 13 | `src/modules/rate/schema.ts` |
| `rate.contract_rate_items` | 13 | `src/modules/rate/schema.ts` |
| `renewals.contract_renewals` | 15 | `src/modules/renewals/schema.ts` |
| `templates.contract_template_clauses` | 13 | `src/modules/templates/schema.ts` |
| `templates.contract_templates` | 10 | `src/modules/templates/schema.ts` |
| `versions.contract_redlines` | 9 | `src/modules/versions/schema.ts` |
| `versions.contract_versions` | 7 | `src/modules/versions/schema.ts` |

### court — `civitas_court`

22 tables in 1 schema(s): `court`.

| Schema.table | Cols | Source |
|---|---|---|
| `court.appeals` | 15 | `src/modules/appeal/schema.ts` |
| `court.benches` | 11 | `src/modules/court-registry/schema.ts` |
| `court.case_defect` | 14 | `src/modules/scrutiny/schema.ts` |
| `court.case_parcels` | 19 | `src/modules/case-parcel/schema.ts` |
| `court.case_parties` | 15 | `src/modules/case-registry/schema.ts` |
| `court.case_scrutiny` | 12 | `src/modules/scrutiny/schema.ts` |
| `court.case_state_transitions` | 10 | `src/modules/case-registry/schema.ts` |
| `court.cases` | 18 | `src/modules/case-registry/schema.ts` |
| `court.cause_list_items` | 14 | `src/modules/cause-list/schema.ts` |
| `court.cause_lists` | 11 | `src/modules/cause-list/schema.ts` |
| `court.certified_copies` | 23 | `src/modules/certified-copy/schema.ts` |
| `court.compliance_directions` | 15 | `src/modules/compliance/schema.ts` |
| `court.config_entries` | 16 | `src/modules/config-registry/schema.ts` |
| `court.courts` | 13 | `src/modules/court-registry/schema.ts` |
| `court.evidence` | 19 | `src/modules/evidence/schema.ts` |
| `court.filings` | 12 | `src/modules/filing/schema.ts` |
| `court.hearings` | 14 | `src/modules/hearing/schema.ts` |
| `court.notice_service` | 14 | `src/modules/notice/schema.ts` |
| `court.notices` | 13 | `src/modules/notice/schema.ts` |
| `court.orders` | 22 | `src/modules/order/schema.ts` |
| `court.otp_challenges` | 10 | `src/modules/public-lookup/schema.ts` |
| `court.public_establishments` | 10 | `src/modules/public-lookup/schema.ts` |

### crematorium — `civitas_crematorium`

3 tables in 1 schema(s): `crematorium`.

| Schema.table | Cols | Source |
|---|---|---|
| `crematorium.crematorium_bookings` | 26 | `src/modules/bookings/schema.ts` |
| `crematorium.crematorium_facilities` | 16 | `src/modules/facilities/schema.ts` |
| `crematorium.crematorium_service_register` | 15 | `src/modules/records/schema.ts` |

### crm — `civitas_crm`

26 tables in 1 schema(s): `crm`.

| Schema.table | Cols | Source |
|---|---|---|
| `crm.accounts` | 16 | `src/modules/contacts/schema.ts` |
| `crm.activities` | 20 | `src/modules/activities/schema.ts` |
| `crm.appointments` | 13 | `src/modules/appointments/schema.ts` |
| `crm.assignment_rules` | 11 | `src/modules/leads/schema.ts` |
| `crm.citizen_feedback` | 11 | `src/modules/sentiment/schema.ts` |
| `crm.commission_ledger` | 12 | `src/modules/commissions/schema.ts` |
| `crm.commission_rules` | 12 | `src/modules/commissions/schema.ts` |
| `crm.contact_import_batches` | 11 | `src/modules/contacts/schema.ts` |
| `crm.contacts` | 48 | `src/modules/contacts/schema.ts` |
| `crm.custom_fields` | 12 | `src/modules/custom-fields/schema.ts` |
| `crm.deals` | 30 | `src/modules/deals/schema.ts` |
| `crm.dedup_dismissals` | 8 | `src/modules/contacts/dedup-schema.ts` |
| `crm.dedup_rules` | 12 | `src/modules/contacts/dedup-schema.ts` |
| `crm.interaction_sentiments` | 17 | `src/modules/sentiment/schema.ts` |
| `crm.lead_capture_forms` | 15 | `src/modules/leads/capture-forms-schema.ts` |
| `crm.lead_field_rules` | 11 | `src/modules/leads/field-rules-schema.ts` |
| `crm.lead_qualifications` | 9 | `src/modules/leads/qualification-schema.ts` |
| `crm.lead_reason_codes` | 11 | `src/modules/leads/reason-codes-schema.ts` |
| `crm.lead_score_history` | 9 | `src/modules/leads/score-rules-schema.ts` |
| `crm.lead_score_rules` | 12 | `src/modules/leads/score-rules-schema.ts` |
| `crm.onboarding_cases` | 15 | `src/modules/onboarding/schema.ts` |
| `crm.pipelines` | 13 | `src/modules/pipelines/schema.ts` |
| `crm.qualification_frameworks` | 10 | `src/modules/leads/qualification-schema.ts` |
| `crm.qualification_questions` | 13 | `src/modules/leads/qualification-schema.ts` |
| `crm.referrals` | 11 | `src/modules/referrals/schema.ts` |
| `crm.subscriptions` | 16 | `src/modules/subscriptions/schema.ts` |

### document — `civitas_document`

14 tables in 2 schema(s): `bulk_scan`, `document`.

| Schema.table | Cols | Source |
|---|---|---|
| `bulk_scan.batch_files` | 50 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.batches` | 19 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.file_events` | 10 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.links` | 16 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.profiles` | 11 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.settings` | 8 | `src/modules/bulk-scan/schema.ts` |
| `bulk_scan.settings_change_requests` | 17 | `src/modules/bulk-scan/schema.ts` |
| `document.approvals` | 10 | `src/modules/workflow/schema.ts` |
| `document.daks` | 16 | `src/modules/workflow/schema.ts` |
| `document.file_shares` | 8 | `src/modules/sharing/schema.ts` |
| `document.file_versions` | 9 | `src/modules/files/schema.ts` |
| `document.files` | 15 | `src/modules/files/schema.ts` |
| `document.folders` | 9 | `src/modules/folders/schema.ts` |
| `document.notings` | 6 | `src/modules/workflow/schema.ts` |

### drainage — `civitas_drainage`

3 tables in 1 schema(s): `civitas_drainage`.

| Schema.table | Cols | Source |
|---|---|---|
| `civitas_drainage.drainage_complaints` | 19 | `src/modules/complaints/schema.ts` |
| `civitas_drainage.drainage_field_actions` | 16 | `src/modules/field_actions/schema.ts` |
| `civitas_drainage.drainage_hotspots` | 15 | `src/modules/hotspots/schema.ts` |

### estab — `civitas_estab`

66 tables in 11 schema(s): `assets`, `booking`, `citizen_lease`, `committee`, `consumables`, `facilities`, `files`, `fleet`, `legal`, `quarters`, `spaces`.

| Schema.table | Cols | Source |
|---|---|---|
| `assets.estab_drivers` | 11 | `src/modules/assets/schema.ts` |
| `assets.estab_vehicle_bookings` | 14 | `src/modules/assets/schema.ts` |
| `assets.estab_vehicles` | 13 | `src/modules/assets/schema.ts` |
| `booking.estab_booking_calendar` | 14 | `src/modules/booking/schema.ts` |
| `booking.estab_bookings` | 33 | `src/modules/booking/schema.ts` |
| `booking.estab_facilities_catalog` | 24 | `src/modules/booking/schema.ts` |
| `citizen_lease.estab_lease_payments` | 16 | `src/modules/citizen-lease/schema.ts` |
| `citizen_lease.estab_lease_properties` | 16 | `src/modules/citizen-lease/schema.ts` |
| `citizen_lease.estab_lease_requests` | 21 | `src/modules/citizen-lease/schema.ts` |
| `citizen_lease.estab_leases` | 20 | `src/modules/citizen-lease/schema.ts` |
| `committee.estab_attendees` | 11 | `src/modules/committee/schema.ts` |
| `committee.estab_committees` | 11 | `src/modules/committee/schema.ts` |
| `committee.estab_compliance` | 16 | `src/modules/committee/schema.ts` |
| `committee.estab_meetings` | 14 | `src/modules/committee/schema.ts` |
| `committee.estab_resolutions` | 13 | `src/modules/committee/schema.ts` |
| `consumables.items` | 13 | `src/modules/consumables/schema.ts` |
| `consumables.transactions` | 9 | `src/modules/consumables/schema.ts` |
| `facilities.estab_guesthouses` | 11 | `src/modules/facilities/schema.ts` |
| `facilities.estab_issues` | 16 | `src/modules/facilities/schema.ts` |
| `facilities.estab_library_books` | 15 | `src/modules/facilities/schema.ts` |
| `facilities.estab_room_bookings` | 19 | `src/modules/facilities/schema.ts` |
| `facilities.estab_rooms` | 12 | `src/modules/facilities/schema.ts` |
| `files.estab_annual_review` | 10 | `src/modules/records/schema.ts` |
| `files.estab_approval_rule` | 17 | `src/modules/approval-rules/schema.ts` |
| `files.estab_archival` | 14 | `src/modules/records/schema.ts` |
| `files.estab_charge_handover` | 15 | `src/modules/handover/schema.ts` |
| `files.estab_correspondence` | 18 | `src/modules/correspondence/schema.ts` |
| `files.estab_dfa` | 26 | `src/modules/dfa/schema.ts` |
| `files.estab_dfa_template` | 12 | `src/modules/dfa/schema.ts` |
| `files.estab_dfa_version` | 9 | `src/modules/dfa/schema.ts` |
| `files.estab_dispatch` | 18 | `src/modules/files/schema.ts` |
| `files.estab_doc_seq` | 4 | `src/modules/files/schema.ts` |
| `files.estab_file_attachments` | 10 | `src/modules/files/schema.ts` |
| `files.estab_file_movements` | 8 | `src/modules/files/schema.ts` |
| `files.estab_file_operator` | 16 | `src/modules/operators/schema.ts` |
| `files.estab_file_puc` | 7 | `src/modules/correspondence/schema.ts` |
| `files.estab_file_record` | 18 | `src/modules/records/schema.ts` |
| `files.estab_files` | 26 | `src/modules/files/schema.ts` |
| `files.estab_inward` | 26 | `src/modules/files/schema.ts` |
| `files.estab_inward_movements` | 8 | `src/modules/files/schema.ts` |
| `files.estab_migration_register` | 14 | `src/modules/migration/schema.ts` |
| `files.estab_notings` | 21 | `src/modules/files/schema.ts` |
| `files.estab_record_requisition` | 12 | `src/modules/records/schema.ts` |
| `files.estab_records_officer` | 11 | `src/modules/records/schema.ts` |
| `files.estab_reference` | 13 | `src/modules/referencing/schema.ts` |
| `files.estab_sign_config` | 5 | `src/modules/esign/schema.ts` |
| `files.estab_signature` | 21 | `src/modules/esign/schema.ts` |
| `files.estab_weedout` | 13 | `src/modules/records/schema.ts` |
| `files.file_scanned_documents` | 25 | `src/modules/scan-link/schema.ts` |
| `fleet.driver_roster` | 12 | `src/modules/fleet/schema.ts` |
| `fleet.fuel_logs` | 14 | `src/modules/fleet/schema.ts` |
| `fleet.trip_logs` | 18 | `src/modules/fleet/schema.ts` |
| `fleet.vehicle_documents` | 18 | `src/modules/fleet/schema.ts` |
| `legal.estab_case_dates` | 12 | `src/modules/legal/schema.ts` |
| `legal.estab_court_cases` | 15 | `src/modules/legal/schema.ts` |
| `legal.estab_rti_requests` | 15 | `src/modules/legal/schema.ts` |
| `quarters.estab_licence_fee_rates` | 11 | `src/modules/quarters/schema.ts` |
| `quarters.estab_overstay_penalties` | 14 | `src/modules/quarters/schema.ts` |
| `quarters.estab_quarter_allotments` | 27 | `src/modules/quarters/schema.ts` |
| `quarters.estab_quarters` | 16 | `src/modules/quarters/schema.ts` |
| `spaces.estab_buildings` | 12 | `src/modules/spaces/schema.ts` |
| `spaces.estab_floors` | 10 | `src/modules/spaces/schema.ts` |
| `spaces.estab_maintenance_requests` | 18 | `src/modules/spaces/schema.ts` |
| `spaces.estab_office_rooms` | 13 | `src/modules/spaces/schema.ts` |
| `spaces.estab_seats` | 11 | `src/modules/spaces/schema.ts` |
| `spaces.estab_space_allotments` | 24 | `src/modules/spaces/schema.ts` |

### event — `civitas_event`

4 tables in 1 schema(s): `event`.

| Schema.table | Cols | Source |
|---|---|---|
| `event.event_applications` | 25 | `src/modules/applications/schema.ts` |
| `event.event_noc_requests` | 14 | `src/modules/nocs/schema.ts` |
| `event.event_permits` | 15 | `src/modules/permits/schema.ts` |
| `event.event_post_inspections` | 15 | `src/modules/post_event/schema.ts` |

### field — `civitas_field`

4 tables in 1 schema(s): `field`.

| Schema.table | Cols | Source |
|---|---|---|
| `field.route_plans` | 14 | `src/modules/routes/schema.ts` |
| `field.sync_queue` | 15 | `src/modules/sync/schema.ts` |
| `field.tasks` | 20 | `src/modules/tasks/schema.ts` |
| `field.visits` | 19 | `src/modules/visits/schema.ts` |

### finance — `civitas_finance`

85 tables in 10 schema(s): `ar`, `audit`, `budget`, `gl`, `org`, `payments`, `public`, `recon`, `simplified`, `treasury`.

| Schema.table | Cols | Source |
|---|---|---|
| `ar.advance_receipts` | 22 | `src/modules/sales/schema.ts` |
| `ar.credit_debit_notes` | 29 | `src/modules/sales/schema.ts` |
| `ar.customers` | 18 | `src/modules/sales/schema.ts` |
| `ar.doc_counters` | 5 | `src/modules/sales/schema.ts` |
| `ar.ledger_entries` | 14 | `src/modules/sales/schema.ts` |
| `ar.sales_invoice_lines` | 15 | `src/modules/sales/schema.ts` |
| `ar.sales_invoices` | 36 | `src/modules/sales/schema.ts` |
| `audit.finance_audit_para_events` | 9 | `src/modules/audit/schema.ts` |
| `audit.finance_audit_paras` | 15 | `src/modules/audit/schema.ts` |
| `budget.finance_allocation_distributions` | 22 | `src/modules/budget/distribution-schema.ts` |
| `budget.finance_budget_allocation` | 13 | `src/modules/budget/allocation-schema.ts` |
| `budget.finance_budget_formulation` | 22 | `src/modules/budget/formulation-schema.ts` |
| `budget.finance_budget_outcomes` | 28 | `src/modules/budget/outcome-schema.ts` |
| `budget.finance_budgets` | 14 | `src/modules/budget/schema.ts` |
| `budget.finance_demand_lines` | 9 | `src/modules/budget/demand-lines.ts` |
| `budget.finance_demands` | 13 | `src/modules/budget/schema.ts` |
| `budget.finance_heads` | 15 | `src/modules/budget/schema.ts` |
| `budget.finance_major_heads` | 5 | `src/modules/hoa/schema.ts` |
| `budget.finance_offices` | 10 | `src/modules/budget/office-schema.ts` |
| `budget.finance_reappropriation_log` | 9 | `src/modules/budget/allocation-schema.ts` |
| `budget.finance_reappropriations` | 13 | `src/modules/budget/schema.ts` |
| `budget.finance_resolution_sanction_intake` | 19 | `src/modules/resolution-intake/schema.ts` |
| `budget.finance_sanctions` | 19 | `src/modules/budget/schema.ts` |
| `budget.finance_schemes` | 14 | `src/modules/budget/schema.ts` |
| `budget.finance_supplementary_demands` | 21 | `src/modules/budget/supplementary-schema.ts` |
| `gl.finance_change_requests` | 13 | `src/modules/approvals/schema.ts` |
| `gl.finance_fiscal_years` | 10 | `src/modules/approvals/apply.ts` |
| `gl.finance_gst_rate_master` | 10 | `src/modules/gst/schema.ts` |
| `gl.finance_gst_state_codes` | 8 | `src/modules/gst/schema.ts` |
| `gl.finance_hsn_sac_master` | 10 | `src/modules/gst/schema.ts` |
| `gl.finance_journal_lines` | 14 | `src/modules/gl/schema.ts` |
| `gl.finance_journals` | 20 | `src/modules/gl/schema.ts` |
| `gl.finance_ledger` | 15 | `src/modules/gl/schema.ts` |
| `gl.finance_opening_balances` | 11 | `src/modules/approvals/apply.ts` |
| `gl.finance_period_close` | 3 | `src/modules/approvals/apply.ts` |
| `gl.finance_period_reopen_log` | 8 | `src/modules/period-close/schema.ts` |
| `gl.finance_settings` | 26 | `src/modules/approvals/schema.ts` |
| `gl.finance_vendor_tds` | 21 | `src/modules/tds/repo.ts` |
| `gl.funds` | 13 | `src/modules/gl/schema.ts` |
| `gl.grant_posting_voids` | 11 | `src/modules/grants/schema.ts` |
| `gl.grant_postings` | 13 | `src/modules/grants/schema.ts` |
| `gl.grant_utilisation` | 14 | `src/modules/grants/schema.ts` |
| `gl.grants` | 16 | `src/modules/grants/schema.ts` |
| `gl.gst_return_runs` | 17 | `src/modules/gst-returns/schema.ts` |
| `gl.gst_return_settings` | 5 | `src/modules/gst-returns/schema.ts` |
| `gl.psu_dividends` | 20 | `src/modules/psu-disclosures/schema.ts` |
| `gl.psu_shareholdings` | 15 | `src/modules/psu-disclosures/schema.ts` |
| `gl.stores_valuation_memo` | 12 | `src/modules/gl/stores-memo.ts` |
| `org.cost_centers` | 16 | `src/modules/org-structure/schema.ts` |
| `org.legal_entities` | 26 | `src/modules/org-structure/schema.ts` |
| `org.operating_units` | 13 | `src/modules/org-structure/schema.ts` |
| `org.profit_centers` | 14 | `src/modules/org-structure/schema.ts` |
| `org.purchasing_orgs` | 12 | `src/modules/org-structure/schema.ts` |
| `payments.finance_advances` | 21 | `src/modules/payments/schema.ts` |
| `payments.finance_bank_accounts` | 12 | `src/modules/masters/consumer.ts` |
| `payments.finance_bills` | 34 | `src/modules/payments/schema.ts` |
| `payments.finance_ddo` | 11 | `src/modules/masters/schema.ts` |
| `payments.finance_grn_match` | 8 | `src/modules/payments/schema.ts` |
| `payments.finance_pao` | 11 | `src/modules/masters/schema.ts` |
| `payments.finance_payment_events` | 7 | `src/modules/payments/schema.ts` |
| `payments.finance_payments` | 20 | `src/modules/payments/schema.ts` |
| `payments.finance_pfms` | 41 | `src/modules/payments/schema.ts` |
| `payments.finance_pfms_config` | 5 | `src/modules/pfms/schema.ts` |
| `payments.finance_policy` | 7 | `src/modules/masters/schema.ts` |
| `payments.finance_policy_changes` | 10 | `src/modules/masters/schema.ts` |
| `payments.finance_scanned_documents` | 26 | `src/modules/scan-link/schema.ts` |
| `payments.finance_uc` | 25 | `src/modules/payments/schema.ts` |
| `payments.finance_vendor_bank_changes` | 14 | `src/modules/masters/schema.ts` |
| `payments.finance_vendors` | 24 | `src/modules/masters/schema.ts` |
| `public.finance_anomalies` | 20 | `src/modules/anomaly/schema.ts` |
| `recon.recon_break` | 22 | `src/modules/recon/schema.ts` |
| `recon.recon_policy` | 5 | `src/modules/recon/schema.ts` |
| `recon.recon_run` | 17 | `src/modules/recon/schema.ts` |
| `simplified.accounts` | 13 | `src/modules/simplified/schema.ts` |
| `simplified.transactions` | 18 | `src/modules/simplified/schema.ts` |
| `treasury.finance_bank_statement` | 13 | `src/modules/bank-recon/schema.ts` |
| `treasury.finance_bank_statement_lines` | 13 | `src/modules/bank-recon/schema.ts` |
| `treasury.finance_banks` | 12 | `src/modules/treasury/schema.ts` |
| `treasury.finance_challans` | 20 | `src/modules/treasury/schema.ts` |
| `treasury.finance_debt` | 19 | `src/modules/treasury/schema.ts` |
| `treasury.finance_debt_emi` | 14 | `src/modules/treasury/schema.ts` |
| `treasury.finance_deposit_events` | 9 | `src/modules/treasury/schema.ts` |
| `treasury.finance_deposits` | 17 | `src/modules/treasury/schema.ts` |
| `treasury.finance_guarantees` | 16 | `src/modules/treasury/schema.ts` |
| `treasury.finance_instruments` | 33 | `src/modules/treasury/schema.ts` |

### fire — `civitas_fire`

4 tables in 4 schema(s): `fire_applications`, `fire_inspections`, `fire_lifecycle`, `fire_nocs`.

| Schema.table | Cols | Source |
|---|---|---|
| `fire_applications.fire_applications` | 21 | `src/modules/applications/schema.ts` |
| `fire_inspections.fire_inspections` | 15 | `src/modules/inspections/schema.ts` |
| `fire_lifecycle.fire_renewals` | 16 | `src/modules/lifecycle/schema.ts` |
| `fire_nocs.fire_nocs` | 15 | `src/modules/nocs/schema.ts` |

### gateway — `civitas_gateway`

2 tables in 1 schema(s): `catalogue`.

| Schema.table | Cols | Source |
|---|---|---|
| `catalogue.api_changelog` | 9 | `src/modules/catalogue/schema.ts` |
| `catalogue.api_entry` | 18 | `src/modules/catalogue/schema.ts` |

### grant — `civitas_grant`

17 tables in 5 schema(s): `application`, `beneficiary`, `disbursement`, `scheme`, `utilisation`.

| Schema.table | Cols | Source |
|---|---|---|
| `application.grant_app_documents` | 11 | `src/modules/application/schema.ts` |
| `application.grant_applications` | 24 | `src/modules/application/schema.ts` |
| `application.grant_sanction_counters` | 3 | `src/modules/application/schema.ts` |
| `application.grant_scores` | 13 | `src/modules/application/schema.ts` |
| `beneficiary.grant_aadhaar_links` | 13 | `src/modules/beneficiary/schema.ts` |
| `beneficiary.grant_bank_accounts` | 13 | `src/modules/beneficiary/schema.ts` |
| `beneficiary.grant_beneficiaries` | 16 | `src/modules/beneficiary/schema.ts` |
| `beneficiary.grant_beneficiary_counters` | 2 | `src/modules/beneficiary/schema.ts` |
| `disbursement.grant_disbursements` | 18 | `src/modules/disbursement/schema.ts` |
| `disbursement.grant_installments` | 15 | `src/modules/disbursement/schema.ts` |
| `disbursement.grant_pfms_records` | 12 | `src/modules/disbursement/schema.ts` |
| `scheme.grant_eligibility_criteria` | 13 | `src/modules/scheme/schema.ts` |
| `scheme.grant_schemes` | 21 | `src/modules/scheme/schema.ts` |
| `utilisation.grant_audit_paras` | 14 | `src/modules/utilisation/schema.ts` |
| `utilisation.grant_compliance_reports` | 12 | `src/modules/utilisation/schema.ts` |
| `utilisation.grant_uc_statements` | 22 | `src/modules/utilisation/schema.ts` |
| `utilisation.grant_uc_validations` | 9 | `src/modules/utilisation/schema.ts` |

### helpdesk — `civitas_helpdesk`

30 tables in 1 schema(s): `helpdesk`.

| Schema.table | Cols | Source |
|---|---|---|
| `helpdesk.agent_capacity` | 9 | `src/modules/routing/capacity-schema.ts` |
| `helpdesk.automation_rules` | 13 | `src/modules/automation/schema.ts` |
| `helpdesk.business_calendars` | 8 | `src/modules/sla/calendar-schema.ts` |
| `helpdesk.catalogue_offerings` | 16 | `src/modules/catalogue/schema.ts` |
| `helpdesk.catalogue_olas` | 12 | `src/modules/catalogue/schema.ts` |
| `helpdesk.categories` | 9 | `src/modules/config/categories-schema.ts` |
| `helpdesk.ces_responses` | 7 | `src/modules/sla/ces-schema.ts` |
| `helpdesk.csat_responses` | 7 | `src/modules/sla/schema.ts` |
| `helpdesk.dispositions` | 7 | `src/modules/config/dispositions-schema.ts` |
| `helpdesk.helpdesk_road_hotspot_links` | 11 | `src/modules/road-hotspot/schema.ts` |
| `helpdesk.helpdesk_road_hotspots` | 16 | `src/modules/road-hotspot/schema.ts` |
| `helpdesk.helpdesk_sanitation_complaints` | 22 | `src/modules/sanitation/schema.ts` |
| `helpdesk.helpdesk_sanitation_field_actions` | 15 | `src/modules/sanitation/schema.ts` |
| `helpdesk.hold_queue` | 7 | `src/modules/routing/queue-schema.ts` |
| `helpdesk.request_approvals` | 8 | `src/modules/catalogue/schema.ts` |
| `helpdesk.request_stage_events` | 8 | `src/modules/catalogue/schema.ts` |
| `helpdesk.routing_failures` | 6 | `src/modules/routing/failure-log-schema.ts` |
| `helpdesk.routing_rules` | 12 | `src/modules/routing/schema.ts` |
| `helpdesk.saved_views` | 10 | `src/modules/tickets/views-schema.ts` |
| `helpdesk.service_requests` | 18 | `src/modules/catalogue/schema.ts` |
| `helpdesk.sla_extensions` | 9 | `src/modules/sla/extensions-schema.ts` |
| `helpdesk.sla_pauses` | 8 | `src/modules/sla/pause-schema.ts` |
| `helpdesk.sla_policies` | 11 | `src/modules/sla/schema.ts` |
| `helpdesk.status_config` | 8 | `src/modules/config/statuses-schema.ts` |
| `helpdesk.ticket_escalations` | 9 | `src/modules/sla/schema.ts` |
| `helpdesk.ticket_knowledge_links` | 7 | `src/modules/knowledge/schema.ts` |
| `helpdesk.ticket_links` | 7 | `src/modules/tickets/links-schema.ts` |
| `helpdesk.ticket_notes` | 8 | `src/modules/tickets/notes-schema.ts` |
| `helpdesk.ticket_transfers` | 9 | `src/modules/tickets/transfer-schema.ts` |
| `helpdesk.tickets` | 25 | `src/modules/tickets/schema.ts` |

### hrms — `civitas_hrms`

184 tables in 29 schema(s): `agency`, `appraisal`, `apprenticeship`, `assessment`, `attendance`, `candidate`, `claims`, `competency`, `consultant`, `contracts`, `cpf`, `disciplinary`, `employee`, `gpf`, `learning`, `leave`, `lifecycle`, `manpower`, `medical`, `nps`, `outsourced`, `payroll`, `pension`, `recruitment`, `reservation`, `scheduler`, `seniority`, `training`, `workforce_core`.

| Schema.table | Cols | Source |
|---|---|---|
| `agency.hrms_contractor_bills` | 35 | `src/modules/contractor-bill/schema.ts` |
| `agency.hrms_contractors` | 16 | `src/modules/contractor-bill/schema.ts` |
| `appraisal.hrms_360_feedback` | 9 | `src/modules/appraisals/schema.ts` |
| `appraisal.hrms_apar_disclosures` | 12 | `src/modules/appraisals/schema.ts` |
| `appraisal.hrms_apar_scores` | 12 | `src/modules/apar/schema.ts` |
| `appraisal.hrms_apar_stage_history` | 11 | `src/modules/apar/schema.ts` |
| `appraisal.hrms_appraisals` | 24 | `src/modules/appraisals/schema.ts` |
| `appraisal.hrms_bell_curve_results` | 7 | `src/modules/appraisals/schema.ts` |
| `appraisal.hrms_calibration_sessions` | 10 | `src/modules/appraisals/schema.ts` |
| `appraisal.hrms_rating_appeals` | 13 | `src/modules/appraisals/schema.ts` |
| `apprenticeship.hrms_apprentice_stipends` | 27 | `src/modules/apprentice-stipend/schema.ts` |
| `apprenticeship.hrms_apprenticeships` | 17 | `src/modules/apprentice-stipend/schema.ts` |
| `assessment.assessments` | 14 | `src/modules/assessment/schema.ts` |
| `assessment.attempt_answers` | 6 | `src/modules/assessment/schema.ts` |
| `assessment.attempts` | 10 | `src/modules/assessment/schema.ts` |
| `assessment.certificates` | 10 | `src/modules/assessment/schema.ts` |
| `assessment.hrms_assessment_attempts` | 43 | `src/modules/recruitment/attempt-schema.ts` |
| `assessment.hrms_assessment_blueprints` | 19 | `src/modules/recruitment/blueprint-schema.ts` |
| `assessment.hrms_assessment_evaluations` | 10 | `src/modules/recruitment/result-schema.ts` |
| `assessment.hrms_assessment_events` | 8 | `src/modules/recruitment/blueprint-schema.ts` |
| `assessment.hrms_assessment_questions` | 19 | `src/modules/recruitment/blueprint-schema.ts` |
| `assessment.hrms_assessment_responses` | 9 | `src/modules/recruitment/attempt-schema.ts` |
| `assessment.hrms_assessment_result_events` | 7 | `src/modules/recruitment/result-schema.ts` |
| `assessment.hrms_assessment_schedules` | 16 | `src/modules/recruitment/attempt-schema.ts` |
| `assessment.question_banks` | 7 | `src/modules/assessment/schema.ts` |
| `assessment.questions` | 9 | `src/modules/assessment/schema.ts` |
| `attendance.hrms_attendance` | 15 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_attendance_locks` | 12 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_attendance_regularisations` | 13 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_face_config` | 10 | `src/modules/face-verification/schema.ts` |
| `attendance.hrms_face_verification_log` | 16 | `src/modules/face-verification/schema.ts` |
| `attendance.hrms_geo_attendance` | 17 | `src/modules/geo-attendance/schema.ts` |
| `attendance.hrms_overtime_requests` | 15 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_shift_assignments` | 11 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_shift_change_requests` | 15 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_shifts` | 11 | `src/modules/attendance/schema.ts` |
| `attendance.hrms_wfh_requests` | 14 | `src/modules/attendance/schema.ts` |
| `candidate.hrms_candidate_certifications` | 10 | `src/modules/recruitment/skills-schema.ts` |
| `candidate.hrms_candidate_credentials` | 9 | `src/modules/recruitment/skills-schema.ts` |
| `candidate.hrms_candidate_education` | 13 | `src/modules/recruitment/candidate-schema.ts` |
| `candidate.hrms_candidate_employment` | 12 | `src/modules/recruitment/candidate-schema.ts` |
| `candidate.hrms_candidate_languages` | 9 | `src/modules/recruitment/skills-schema.ts` |
| `candidate.hrms_candidate_otp_challenges` | 9 | `src/modules/recruitment/candidate-schema.ts` |
| `candidate.hrms_candidate_references` | 11 | `src/modules/recruitment/candidate-schema.ts` |
| `candidate.hrms_candidate_resumes` | 13 | `src/modules/recruitment/candidate-schema.ts` |
| `candidate.hrms_candidate_skills` | 7 | `src/modules/recruitment/skills-schema.ts` |
| `candidate.hrms_candidates` | 38 | `src/modules/recruitment/candidate-schema.ts` |
| `claims.hrms_cea_claims` | 21 | `src/modules/claims/schema.ts` |
| `claims.hrms_ltc_claims` | 23 | `src/modules/claims/schema.ts` |
| `competency.competencies` | 10 | `src/modules/competency/schema.ts` |
| `competency.employee_competencies` | 8 | `src/modules/competency/schema.ts` |
| `competency.frameworks` | 7 | `src/modules/competency/schema.ts` |
| `competency.role_requirements` | 6 | `src/modules/competency/schema.ts` |
| `consultant.hrms_consultant_invoices` | 34 | `src/modules/consultant-invoice/schema.ts` |
| `contracts.hrms_contract_config` | 14 | `src/modules/contracts/schema.ts` |
| `contracts.hrms_contract_notifications` | 6 | `src/modules/contracts/schema.ts` |
| `contracts.hrms_contract_renewals` | 23 | `src/modules/contracts/schema.ts` |
| `contracts.hrms_contract_seq` | 2 | `src/modules/contracts/schema.ts` |
| `contracts.hrms_contracts` | 15 | `src/modules/contracts/schema.ts` |
| `cpf.hrms_cpf_accounts` | 16 | `src/modules/cpf/schema.ts` |
| `cpf.hrms_cpf_ledger` | 16 | `src/modules/cpf/schema.ts` |
| `disciplinary.hrms_coi_declarations` | 15 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_disciplinary_cases` | 29 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_disciplinary_events` | 9 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_icc_annual_reports` | 8 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_icc_complaints` | 12 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_icc_hearings` | 9 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_icc_timelines` | 8 | `src/modules/disciplinary/schema.ts` |
| `disciplinary.hrms_suspensions` | 22 | `src/modules/disciplinary/schema.ts` |
| `employee.engagement_type_catalogue` | 19 | `src/modules/employee/engagement-policy.ts` |
| `employee.hrms_audit_log` | 11 | `src/shared/audit-log.ts` |
| `employee.hrms_bulk_import_batches` | 6 | `src/modules/bulk-import/schema.ts` |
| `employee.hrms_bulk_import_rows` | 8 | `src/modules/bulk-import/schema.ts` |
| `employee.hrms_confirmation_recommendations` | 11 | `src/modules/employee/schema.ts` |
| `employee.hrms_departments` | 16 | `src/modules/employee/schema.ts` |
| `employee.hrms_designations` | 12 | `src/modules/employee/schema.ts` |
| `employee.hrms_employee_addresses` | 16 | `src/modules/employee/schema.ts` |
| `employee.hrms_employee_docs` | 12 | `src/modules/employee/schema.ts` |
| `employee.hrms_employee_nominees` | 14 | `src/modules/employee/schema.ts` |
| `employee.hrms_employee_risk_scores` | 10 | `src/modules/ai-fraud/schema.ts` |
| `employee.hrms_employee_scanned_documents` | 25 | `src/modules/employee/scan-link-schema.ts` |
| `employee.hrms_employee_types` | 25 | `src/modules/employee/employee-types-routes.ts` |
| `employee.hrms_employees` | 67 | `src/modules/employee/schema.ts` |
| `employee.hrms_fraud_alerts` | 16 | `src/modules/ai-fraud/schema.ts` |
| `employee.hrms_grade_bands` | 15 | `src/modules/employee/schema.ts` |
| `employee.hrms_grievance_events` | 10 | `src/modules/grievance/schema.ts` |
| `employee.hrms_grievance_seq` | 3 | `src/modules/grievance/schema.ts` |
| `employee.hrms_grievances` | 20 | `src/modules/grievance/schema.ts` |
| `employee.hrms_loans` | 19 | `src/modules/employee/loans-consumer.ts` |
| `employee.hrms_office_locations` | 10 | `src/modules/geo-attendance/schema.ts` |
| `employee.hrms_pay_profiles` | 22 | `src/modules/pay-profile/schema.ts` |
| `employee.hrms_pension_scheme_changes` | 25 | `src/modules/employee/schema.ts` |
| `employee.hrms_policy_settings` | 7 | `src/modules/policy-settings/schema.ts` |
| `employee.hrms_probation_extensions` | 12 | `src/modules/employee/schema.ts` |
| `employee.hrms_profile_photos` | 11 | `src/modules/face-verification/schema.ts` |
| `employee.hrms_recommendations` | 12 | `src/modules/ai-fraud/schema.ts` |
| `employee.hrms_salary_advances` | 16 | `src/modules/employee/loans-consumer.ts` |
| `employee.medical_insurance` | 16 | `src/modules/medical/schema.ts` |
| `gpf.hrms_gpf_accounts` | 15 | `src/modules/gpf/schema.ts` |
| `gpf.hrms_gpf_ledger` | 12 | `src/modules/gpf/schema.ts` |
| `learning.course_prerequisites` | 4 | `src/modules/learning/schema.ts` |
| `learning.courses` | 11 | `src/modules/learning/schema.ts` |
| `learning.enrollments` | 10 | `src/modules/learning/schema.ts` |
| `learning.lesson_progress` | 6 | `src/modules/learning/schema.ts` |
| `learning.lessons` | 10 | `src/modules/learning/schema.ts` |
| `learning.modules` | 6 | `src/modules/learning/schema.ts` |
| `learning.training_plan_items` | 8 | `src/modules/learning/schema.ts` |
| `learning.training_plans` | 10 | `src/modules/learning/schema.ts` |
| `leave.hrms_comp_off` | 14 | `src/modules/leave/schema.ts` |
| `leave.hrms_holidays` | 9 | `src/modules/holidays/schema.ts` |
| `leave.hrms_leave_allocs` | 17 | `src/modules/leave/schema.ts` |
| `leave.hrms_leave_apps` | 19 | `src/modules/leave/schema.ts` |
| `leave.hrms_leave_conversions` | 11 | `src/modules/leave/schema.ts` |
| `leave.hrms_leave_policy_rules` | 24 | `src/modules/leave/policy-schema.ts` |
| `leave.hrms_leave_tenant_config` | 9 | `src/modules/leave/schema.ts` |
| `leave.hrms_leave_type_changes` | 18 | `src/modules/leave/schema.ts` |
| `leave.hrms_leave_types` | 18 | `src/modules/leave/schema.ts` |
| `lifecycle.hrms_bgv_checks` | 11 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_board_decision_intake` | 16 | `src/modules/board-intake/schema.ts` |
| `lifecycle.hrms_buddy_assignments` | 8 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_deputations` | 35 | `src/modules/deputation/schema.ts` |
| `lifecycle.hrms_employee_education` | 10 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_employee_employment_history` | 9 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_employee_holds` | 17 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_mandatory_doc_configs` | 7 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_onboarding_documents` | 14 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_onboarding_tasks` | 11 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_policy_acknowledgements` | 7 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_promotions` | 15 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_property_returns` | 10 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_rti_requests` | 21 | `src/modules/rti/schema.ts` |
| `lifecycle.hrms_separation_checklist` | 10 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_separations` | 19 | `src/modules/lifecycle/schema.ts` |
| `lifecycle.hrms_service_book_entries` | 15 | `src/modules/service-book/schema.ts` |
| `lifecycle.hrms_transfers` | 22 | `src/modules/lifecycle/schema.ts` |
| `manpower.plan_roster` | 6 | `src/modules/manpower-planning/schema.ts` |
| `manpower.plans` | 18 | `src/modules/manpower-planning/schema.ts` |
| `manpower.requisitions` | 16 | `src/modules/manpower-planning/schema.ts` |
| `medical.hrms_medical_claims` | 22 | `src/modules/medical/schema.ts` |
| `nps.hrms_nps_accounts` | 17 | `src/modules/nps/schema.ts` |
| `nps.hrms_nps_contributions` | 16 | `src/modules/nps/schema.ts` |
| `outsourced.hrms_outsourced_contracts` | 16 | `src/modules/outsourced/schema.ts` |
| `payroll.payroll_slip_templates` | 9 | `src/modules/payroll-config/schema.ts` |
| `pension.hrms_pension_records` | 25 | `src/modules/pension/schema.ts` |
| `recruitment.hrms_application_fees` | 16 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_applications` | 41 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interview_comms` | 12 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interview_panelists` | 14 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interview_recordings` | 18 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interview_responses` | 17 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interview_scores` | 11 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_interviews` | 31 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_jd_templates` | 17 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_job_alerts` | 9 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_job_openings` | 39 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_offer_events` | 9 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_offers` | 44 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_qualification_requirements` | 15 | `src/modules/recruitment/qualification-schema.ts` |
| `recruitment.hrms_recruitment_edition_policy` | 7 | `src/modules/recruitment/edition-policy-repo.ts` |
| `recruitment.hrms_recruitment_settings` | 10 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_requisition_approvals` | 9 | `src/modules/recruitment/requisition-schema.ts` |
| `recruitment.hrms_requisitions` | 38 | `src/modules/recruitment/requisition-schema.ts` |
| `recruitment.hrms_reservation_rosters` | 15 | `src/modules/recruitment/reservation-schema.ts` |
| `recruitment.hrms_screening_events` | 11 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_screening_overrides` | 19 | `src/modules/recruitment/schema.ts` |
| `recruitment.hrms_selection_list_entries` | 10 | `src/modules/recruitment/selection-schema.ts` |
| `recruitment.hrms_selection_lists` | 17 | `src/modules/recruitment/selection-schema.ts` |
| `recruitment.hrms_vacancy_corrigenda` | 10 | `src/modules/recruitment/schema.ts` |
| `reservation.hrms_roster_points` | 8 | `src/modules/reservation/schema.ts` |
| `reservation.hrms_rosters` | 21 | `src/modules/reservation/schema.ts` |
| `reservation.hrms_sanctioned_posts` | 13 | `src/modules/reservation/schema.ts` |
| `scheduler.hrms_due_list` | 11 | `src/modules/scheduler/schema.ts` |
| `scheduler.hrms_scheduler_runs` | 9 | `src/modules/scheduler/schema.ts` |
| `seniority.hrms_seniority_list_entries` | 14 | `src/modules/seniority/schema.ts` |
| `seniority.hrms_seniority_lists` | 15 | `src/modules/seniority/schema.ts` |
| `training.hrms_nominations` | 19 | `src/modules/training/schema.ts` |
| `training.hrms_session_attendance` | 7 | `src/modules/training-admin/schema.ts` |
| `training.hrms_training_sessions` | 14 | `src/modules/training-admin/schema.ts` |
| `training.hrms_trainings` | 19 | `src/modules/training/schema.ts` |
| `workforce_core.cadre` | 12 | `src/modules/workforce-core/schema.ts` |
| `workforce_core.employee_cadre` | 12 | `src/modules/workforce-core/schema.ts` |
| `workforce_core.post` | 15 | `src/modules/workforce-core/schema.ts` |
| `workforce_core.post_occupancy` | 13 | `src/modules/workforce-core/schema.ts` |
| `workforce_core.posting_ledger` | 12 | `src/modules/workforce-core/schema.ts` |

### identity — `civitas_identity`

23 tables in 12 schema(s): `apikeys`, `breakglass`, `devices`, `mfa`, `public`, `rbac`, `saml`, `scim`, `sessions`, `sync`, `users`, `webauthn`.

| Schema.table | Cols | Source |
|---|---|---|
| `apikeys.api_key_audit` | 7 | `src/modules/apikeys/schema.ts` |
| `apikeys.api_keys` | 16 | `src/modules/apikeys/schema.ts` |
| `breakglass.grants` | 14 | `src/modules/breakglass/schema.ts` |
| `devices.registered_devices` | 14 | `src/modules/devices/schema.ts` |
| `mfa.configs` | 14 | `src/modules/mfa/schema.ts` |
| `public.identity_kc_reconciliations` | 13 | `src/shared/kc-reconcile.ts` |
| `rbac.permissions` | 10 | `src/modules/rbac/schema.ts` |
| `rbac.role_assignment_history` | 8 | `src/modules/rbac/schema.ts` |
| `rbac.role_assignments` | 10 | `src/modules/rbac/schema.ts` |
| `rbac.role_permissions` | 6 | `src/modules/rbac/schema.ts` |
| `rbac.roles` | 11 | `src/modules/rbac/schema.ts` |
| `saml.tenant_config` | 13 | `src/modules/saml/schema.ts` |
| `scim.scim_tokens` | 13 | `src/modules/scim/schema.ts` |
| `sessions.sessions` | 19 | `src/modules/sessions/schema.ts` |
| `sync.entity_changelog` | 10 | `src/modules/devices/schema.ts` |
| `sync.mailbox_cursors` | 9 | `src/modules/devices/schema.ts` |
| `sync.processed_mutations` | 11 | `src/modules/devices/schema.ts` |
| `users.operator_change_requests` | 17 | `src/modules/operators/schema.ts` |
| `users.password_setup_tokens` | 10 | `src/modules/users/onboarding-schema.ts` |
| `users.service_accounts` | 11 | `src/modules/users/schema.ts` |
| `users.tenant_onboarding_settings` | 5 | `src/modules/users/onboarding-schema.ts` |
| `users.users` | 13 | `src/modules/users/schema.ts` |
| `webauthn.credentials` | 9 | `src/modules/webauthn/schema.ts` |

### inspection — `civitas_inspection`

48 tables in 17 schema(s): `assignment`, `capa`, `checklist`, `encroachment`, `enforcement`, `evidence`, `execution`, `findings`, `illegal_construction`, `licence`, `planning`, `reports`, `risk`, `survey`, `sync`, `telemetry`, `universe`.

| Schema.table | Cols | Source |
|---|---|---|
| `assignment.conflict_declarations` | 8 | `src/modules/assignment/schema.ts` |
| `assignment.geo_attendance` | 14 | `src/modules/assignment/schema.ts` |
| `assignment.inspection_assignments` | 13 | `src/modules/assignment/schema.ts` |
| `assignment.inspector_capacity` | 10 | `src/modules/assignment/schema.ts` |
| `assignment.tour_plans` | 16 | `src/modules/assignment/schema.ts` |
| `capa.corrective_actions` | 23 | `src/modules/capa/schema.ts` |
| `checklist.checklist_instances` | 15 | `src/modules/checklist/schema.ts` |
| `checklist.checklist_templates` | 13 | `src/modules/checklist/schema.ts` |
| `encroachment.encroachment_complaints` | 19 | `src/modules/encroachment/schema.ts` |
| `encroachment.encroachment_hearings` | 20 | `src/modules/encroachment/schema.ts` |
| `encroachment.encroachment_notices` | 16 | `src/modules/encroachment/schema.ts` |
| `encroachment.encroachment_removals` | 17 | `src/modules/encroachment/schema.ts` |
| `enforcement.penalty_orders` | 19 | `src/modules/enforcement/schema.ts` |
| `enforcement.penalty_rates` | 14 | `src/modules/enforcement/schema.ts` |
| `enforcement.prosecution_referrals` | 14 | `src/modules/enforcement/schema.ts` |
| `enforcement.show_cause_notices` | 15 | `src/modules/enforcement/schema.ts` |
| `evidence.chain_of_custody` | 8 | `src/modules/evidence/schema.ts` |
| `evidence.digital_signatures` | 11 | `src/modules/evidence/schema.ts` |
| `evidence.evidence_artifacts` | 18 | `src/modules/evidence/schema.ts` |
| `execution.inspection_history` | 10 | `src/modules/execution/schema.ts` |
| `execution.inspections` | 17 | `src/modules/execution/schema.ts` |
| `findings.compliance_notices` | 12 | `src/modules/findings/schema.ts` |
| `findings.finding_sequences` | 5 | `src/modules/findings/schema.ts` |
| `findings.findings` | 19 | `src/modules/findings/schema.ts` |
| `illegal_construction.illegal_construction_actions` | 17 | `src/modules/illegal-construction/schema.ts` |
| `illegal_construction.illegal_construction_cases` | 23 | `src/modules/illegal-construction/schema.ts` |
| `licence.licence_conditions` | 12 | `src/modules/licence/schema.ts` |
| `licence.licences` | 19 | `src/modules/licence/schema.ts` |
| `planning.inspection_plans` | 18 | `src/modules/planning/schema.ts` |
| `reports.inspection_reports` | 22 | `src/modules/reports/schema.ts` |
| `reports.observations` | 11 | `src/modules/reports/schema.ts` |
| `risk.risk_models` | 11 | `src/modules/risk/schema.ts` |
| `risk.risk_scores` | 11 | `src/modules/risk/schema.ts` |
| `survey.sampling_frames` | 11 | `src/modules/survey/schema.ts` |
| `survey.survey_aggregations` | 9 | `src/modules/survey/schema.ts` |
| `survey.survey_definitions` | 15 | `src/modules/survey/schema.ts` |
| `survey.survey_responses` | 14 | `src/modules/survey/schema.ts` |
| `sync.sync_cursors` | 8 | `src/modules/sync/schema.ts` |
| `sync.sync_packages` | 14 | `src/modules/sync/schema.ts` |
| `sync.sync_uploads` | 14 | `src/modules/sync/schema.ts` |
| `telemetry.alert_rules` | 13 | `src/modules/telemetry/schema.ts` |
| `telemetry.devices` | 16 | `src/modules/telemetry/schema.ts` |
| `telemetry.telemetry_alerts` | 17 | `src/modules/telemetry/schema.ts` |
| `telemetry.telemetry_readings` | 13 | `src/modules/telemetry/schema.ts` |
| `universe.inspection_types` | 13 | `src/modules/universe/schema.ts` |
| `universe.provisions` | 12 | `src/modules/universe/schema.ts` |
| `universe.regulated_entities` | 21 | `src/modules/universe/schema.ts` |
| `universe.vocabularies` | 12 | `src/modules/universe/schema.ts` |

### install — `civitas_install`

6 tables in 2 schema(s): `install`, `orchestrator`.

| Schema.table | Cols | Source |
|---|---|---|
| `install.domain_pack_activations` | 14 | `src/modules/stages/schema.ts` |
| `install.silo_provisions` | 15 | `src/modules/provisioning/schema.ts` |
| `install.stages` | 15 | `src/modules/stages/schema.ts` |
| `orchestrator.step_definitions` | 16 | `src/modules/orchestrator/schema.ts` |
| `orchestrator.step_executions` | 14 | `src/modules/orchestrator/schema.ts` |
| `orchestrator.wizard_definitions` | 10 | `src/modules/orchestrator/schema.ts` |

### inventory — `civitas_inventory`

23 tables in 1 schema(s): `inventory`.

| Schema.table | Cols | Source |
|---|---|---|
| `inventory.batches` | 13 | `src/modules/batches/schema.ts` |
| `inventory.bins` | 14 | `src/modules/items/schema.ts` |
| `inventory.categories` | 10 | `src/modules/items/schema.ts` |
| `inventory.cost_layers` | 14 | `src/modules/costing/schema.ts` |
| `inventory.custodians` | 13 | `src/modules/items/schema.ts` |
| `inventory.cycle_counts` | 23 | `src/modules/cycle-count/schema.ts` |
| `inventory.goods_returns` | 17 | `src/modules/items/schema.ts` |
| `inventory.item_stock_links` | 9 | `src/modules/item-links/schema.ts` |
| `inventory.item_substitutes` | 11 | `src/modules/items/schema.ts` |
| `inventory.items` | 26 | `src/modules/items/schema.ts` |
| `inventory.movement_lines` | 9 | `src/modules/movements/schema.ts` |
| `inventory.movements` | 19 | `src/modules/movements/schema.ts` |
| `inventory.reason_codes` | 7 | `src/modules/movements/schema.ts` |
| `inventory.reservations` | 14 | `src/modules/items/schema.ts` |
| `inventory.serial_numbers` | 11 | `src/modules/batches/schema.ts` |
| `inventory.stock_balances` | 9 | `src/modules/movements/schema.ts` |
| `inventory.stock_ledger` | 16 | `src/modules/movements/schema.ts` |
| `inventory.store_receipt_notes` | 8 | `src/modules/srn/schema.ts` |
| `inventory.stores` | 11 | `src/modules/stores/schema.ts` |
| `inventory.tenant_settings` | 6 | `src/modules/items/schema.ts` |
| `inventory.three_way_matches` | 26 | `src/modules/matching/schema.ts` |
| `inventory.uoms` | 9 | `src/modules/items/schema.ts` |
| `inventory.warehouses` | 11 | `src/modules/warehouses/schema.ts` |

### journey — `civitas_journey`

4 tables in 1 schema(s): `journey`.

| Schema.table | Cols | Source |
|---|---|---|
| `journey.journey_executions` | 13 | `src/modules/executions/schema.ts` |
| `journey.journeys` | 11 | `src/modules/journeys/schema.ts` |
| `journey.step_executions` | 17 | `src/modules/steps/schema.ts` |
| `journey.triggers` | 11 | `src/modules/triggers/schema.ts` |

### knowledge — `civitas_knowledge`

11 tables in 1 schema(s): `knowledge`.

| Schema.table | Cols | Source |
|---|---|---|
| `knowledge.assistant_interactions` | 11 | `src/modules/assistant/schema.ts` |
| `knowledge.categories` | 13 | `src/modules/categories/schema.ts` |
| `knowledge.document_shares` | 11 | `src/modules/sharing/schema.ts` |
| `knowledge.document_versions` | 12 | `src/modules/versions/schema.ts` |
| `knowledge.documents` | 15 | `src/modules/documents/schema.ts` |
| `knowledge.faqs` | 12 | `src/modules/assistant/schema.ts` |
| `knowledge.guided_flows` | 11 | `src/modules/assistant/schema.ts` |
| `knowledge.policy_acknowledgements` | 6 | `src/modules/policies/schema.ts` |
| `knowledge.policy_documents` | 20 | `src/modules/policies/schema.ts` |
| `knowledge.retention_policies` | 14 | `src/modules/retention/schema.ts` |
| `knowledge.search_index` | 8 | `src/modules/search/schema.ts` |

### legal — `civitas_legal`

30 tables in 13 schema(s): `cases`, `contracts`, `counsel`, `documents`, `ecourts`, `filings`, `hearings`, `limitations`, `notices`, `opinions`, `reminders`, `rti`, `settlements`.

| Schema.table | Cols | Source |
|---|---|---|
| `cases.legal_board_decision_intake` | 16 | `src/modules/board-intake/schema.ts` |
| `cases.legal_case_attachments` | 16 | `src/modules/attachments/schema.ts` |
| `cases.legal_case_types` | 9 | `src/modules/cases/schema.ts` |
| `cases.legal_cases` | 24 | `src/modules/cases/schema.ts` |
| `cases.legal_parties` | 10 | `src/modules/cases/schema.ts` |
| `contracts.legal_clearances` | 11 | `src/modules/contracts/schema.ts` |
| `contracts.legal_contract_reviews` | 13 | `src/modules/contracts/schema.ts` |
| `counsel.empanelled_advocates` | 10 | `src/modules/advocates/schema.ts` |
| `counsel.legal_counsel_briefs` | 16 | `src/modules/counsel/schema.ts` |
| `documents.document_versions` | 8 | `src/modules/documents/schema.ts` |
| `documents.matter_documents` | 15 | `src/modules/documents/schema.ts` |
| `ecourts.cause_list_syncs` | 15 | `src/modules/ecourts/sync-schema.ts` |
| `filings.legal_filings` | 15 | `src/modules/filings/schema.ts` |
| `hearings.legal_hearings` | 17 | `src/modules/hearings/schema.ts` |
| `hearings.legal_opinions` | 15 | `src/modules/hearings/schema.ts` |
| `hearings.legal_orders` | 15 | `src/modules/hearings/schema.ts` |
| `limitations.limitation_rules` | 14 | `src/modules/limitations/schema.ts` |
| `notices.legal_notice_responses` | 9 | `src/modules/notices/schema.ts` |
| `notices.legal_notices` | 12 | `src/modules/notices/schema.ts` |
| `opinions.legal_opinions` | 21 | `src/modules/opinions/schema.ts` |
| `reminders.legal_reminders` | 12 | `src/modules/reminders/schema.ts` |
| `rti.rti_appeals` | 16 | `src/modules/rti/schema.ts` |
| `rti.rti_applications` | 20 | `src/modules/rti/schema.ts` |
| `rti.rti_disclosure_log` | 8 | `src/modules/rti/schema.ts` |
| `rti.rti_exemptions` | 7 | `src/modules/rti/schema.ts` |
| `rti.rti_responses` | 8 | `src/modules/rti/schema.ts` |
| `rti.rti_third_party_consults` | 9 | `src/modules/rti/schema.ts` |
| `rti.rti_transfers` | 9 | `src/modules/rti/schema.ts` |
| `settlements.legal_lok_adalat` | 11 | `src/modules/settlements/schema.ts` |
| `settlements.legal_settlements` | 13 | `src/modules/settlements/schema.ts` |

### location — `civitas_location`

20 tables in 5 schema(s): `geofence`, `hierarchy`, `jurisdiction`, `location`, `pincode`.

| Schema.table | Cols | Source |
|---|---|---|
| `geofence.geofences` | 14 | `src/modules/geofence/schema.ts` |
| `hierarchy.administrative_units` | 15 | `src/modules/hierarchy/schema.ts` |
| `hierarchy.offices` | 15 | `src/modules/hierarchy/org-schema.ts` |
| `hierarchy.positions` | 14 | `src/modules/hierarchy/org-schema.ts` |
| `hierarchy.postings` | 15 | `src/modules/hierarchy/org-schema.ts` |
| `hierarchy.unit_types` | 4 | `src/modules/hierarchy/org-schema.ts` |
| `jurisdiction.jurisdictions` | 11 | `src/modules/jurisdiction/schema.ts` |
| `location.cadastral_disputes` | 8 | `src/modules/cadastral/schema.ts` |
| `location.cadastral_parcel_history` | 7 | `src/modules/cadastral/schema.ts` |
| `location.cadastral_parcels` | 14 | `src/modules/cadastral/schema.ts` |
| `location.cadastral_surveys` | 8 | `src/modules/cadastral/schema.ts` |
| `location.geo_points` | 11 | `src/modules/map-markers/schema.ts` |
| `location.infrastructure_assets` | 15 | `src/modules/infrastructure/schema.ts` |
| `location.land_records` | 18 | `src/modules/land-records/schema.ts` |
| `location.locations` | 18 | `src/modules/locations/schema.ts` |
| `location.map_layers` | 12 | `src/modules/map-layers/schema.ts` |
| `location.road_segments` | 12 | `src/modules/road-network/schema.ts` |
| `location.route_networks` | 10 | `src/modules/road-network/schema.ts` |
| `location.spatial_features` | 9 | `src/modules/spatial-exchange/schema.ts` |
| `pincode.pincodes` | 10 | `src/modules/pincode/schema.ts` |

### loyalty — `civitas_loyalty`

6 tables in 1 schema(s): `loyalty`.

| Schema.table | Cols | Source |
|---|---|---|
| `loyalty.accruals` | 11 | `src/modules/accruals/schema.ts` |
| `loyalty.enrolments` | 14 | `src/modules/enrolments/schema.ts` |
| `loyalty.programs` | 12 | `src/modules/programs/schema.ts` |
| `loyalty.redemptions` | 19 | `src/modules/redemptions/schema.ts` |
| `loyalty.tier_assignments` | 9 | `src/modules/tiers/schema.ts` |
| `loyalty.tier_definitions` | 10 | `src/modules/tiers/schema.ts` |

### market — `civitas_market`

4 tables in 1 schema(s): `market`.

| Schema.table | Cols | Source |
|---|---|---|
| `market.market_allotments` | 20 | `src/modules/allotments/schema.ts` |
| `market.market_demands` | 16 | `src/modules/billing/schema.ts` |
| `market.market_lifecycle_requests` | 16 | `src/modules/lifecycle/schema.ts` |
| `market.market_properties` | 18 | `src/modules/properties/schema.ts` |

### meeting — `civitas_meeting`

24 tables in 1 schema(s): `meeting`.

| Schema.table | Cols | Source |
|---|---|---|
| `meeting.action_items` | 25 | `src/modules/action-item/schema.ts` |
| `meeting.action_progress` | 7 | `src/modules/action-item/schema.ts` |
| `meeting.agenda_items` | 22 | `src/modules/agenda/schema.ts` |
| `meeting.agenda_late_requests` | 24 | `src/modules/agenda/schema.ts` |
| `meeting.attendance_records` | 17 | `src/modules/attendance/schema.ts` |
| `meeting.committee_members` | 16 | `src/modules/committee/schema.ts` |
| `meeting.committee_terms_history` | 7 | `src/modules/committee/schema.ts` |
| `meeting.committees` | 21 | `src/modules/committee/schema.ts` |
| `meeting.config_entries` | 16 | `src/modules/config-registry/schema.ts` |
| `meeting.decisions` | 21 | `src/modules/decision/schema.ts` |
| `meeting.meeting_documents` | 20 | `src/modules/ai-assist/schema.ts` |
| `meeting.meeting_series` | 17 | `src/modules/meeting-core/schema.ts` |
| `meeting.meeting_state_transitions` | 8 | `src/modules/meeting-core/schema.ts` |
| `meeting.meeting_types` | 13 | `src/modules/meeting-core/schema.ts` |
| `meeting.meetings` | 36 | `src/modules/meeting-core/schema.ts` |
| `meeting.minutes` | 25 | `src/modules/minutes/schema.ts` |
| `meeting.minutes_versions` | 8 | `src/modules/minutes/schema.ts` |
| `meeting.participants` | 18 | `src/modules/participant/schema.ts` |
| `meeting.recusals` | 11 | `src/modules/voting/schema.ts` |
| `meeting.resolutions` | 31 | `src/modules/decision/schema.ts` |
| `meeting.room_bookings` | 12 | `src/modules/calendar/schema.ts` |
| `meeting.rooms` | 15 | `src/modules/calendar/schema.ts` |
| `meeting.vc_sessions` | 19 | `src/modules/vc-integration/schema.ts` |
| `meeting.votes` | 10 | `src/modules/voting/schema.ts` |

### metadata — `civitas_metadata`

16 tables in 1 schema(s): `metadata`.

| Schema.table | Cols | Source |
|---|---|---|
| `metadata.custom_records` | 9 | `src/modules/entities/schema.ts` |
| `metadata.entity_definitions` | 15 | `src/modules/entities/schema.ts` |
| `metadata.enum_definitions` | 7 | `src/modules/lookups/schema.ts` |
| `metadata.field_definitions` | 20 | `src/modules/entities/schema.ts` |
| `metadata.form_public_endpoints` | 11 | `src/modules/forms/schema.ts` |
| `metadata.form_submissions` | 22 | `src/modules/forms/schema.ts` |
| `metadata.form_versions` | 17 | `src/modules/forms/schema.ts` |
| `metadata.formula_definitions` | 13 | `src/modules/entities/schema.ts` |
| `metadata.kv_store` | 8 | `src/modules/lookups/schema.ts` |
| `metadata.layout_definitions` | 11 | `src/modules/entities/schema.ts` |
| `metadata.lookup_tables` | 9 | `src/modules/lookups/schema.ts` |
| `metadata.lookup_values` | 8 | `src/modules/lookups/schema.ts` |
| `metadata.module_compositions` | 13 | `src/modules/entities/schema.ts` |
| `metadata.number_formats` | 18 | `src/modules/numbering/schema.ts` |
| `metadata.number_sequences` | 5 | `src/modules/numbering/schema.ts` |
| `metadata.validation_rules` | 13 | `src/modules/entities/schema.ts` |

### ml — `civitas_ml`

5 tables in 1 schema(s): `ml`.

| Schema.table | Cols | Source |
|---|---|---|
| `ml.ml_experiments` | 13 | `src/modules/training/schema.ts` |
| `ml.ml_feature_vectors` | 6 | `src/modules/feature-store/schema.ts` |
| `ml.ml_models` | 16 | `src/modules/models/schema.ts` |
| `ml.ml_predictions` | 16 | `src/modules/predictions/schema.ts` |
| `ml.ml_training_runs` | 11 | `src/modules/training/schema.ts` |

### notification — `civitas_notification`

44 tables in 19 schema(s): `alerts`, `analytics`, `bounces`, `bulk`, `channels`, `deliveries`, `digest`, `dlt`, `dnd`, `email`, `experiments`, `i18n`, `notification`, `push`, `scheduling`, `segments`, `stream`, `templates`, `webhook`.

| Schema.table | Cols | Source |
|---|---|---|
| `alerts.alert_events` | 10 | `src/modules/alerts/schema.ts` |
| `alerts.alert_rules` | 13 | `src/modules/alerts/schema.ts` |
| `analytics.click_events` | 5 | `src/modules/analytics/schema.ts` |
| `analytics.delivery_metrics` | 11 | `src/modules/analytics/schema.ts` |
| `analytics.open_events` | 4 | `src/modules/analytics/schema.ts` |
| `bounces.bounce_events` | 15 | `src/modules/bounces/schema.ts` |
| `bounces.complaint_events` | 14 | `src/modules/bounces/schema.ts` |
| `bounces.suppression_list` | 15 | `src/modules/bounces/schema.ts` |
| `bounces.suppression_settings` | 8 | `src/modules/bounces/schema.ts` |
| `bulk.campaign_recipients` | 11 | `src/modules/bulk/schema.ts` |
| `bulk.campaign_responses` | 14 | `src/modules/bulk/schema.ts` |
| `bulk.campaigns` | 16 | `src/modules/bulk/schema.ts` |
| `channels.channel_configs` | 10 | `src/modules/channels/schema.ts` |
| `channels.channel_quotas` | 13 | `src/modules/channels/quota-schema.ts` |
| `channels.channels` | 11 | `src/modules/channels/schema.ts` |
| `deliveries.deliveries` | 18 | `src/modules/deliveries/schema.ts` |
| `digest.digest_buckets` | 15 | `src/modules/digest/schema.ts` |
| `digest.digest_rules` | 13 | `src/modules/digest/schema.ts` |
| `dlt.dlt_templates` | 16 | `src/modules/dlt/schema.ts` |
| `dnd.dnd_windows` | 13 | `src/modules/dnd/schema.ts` |
| `dnd.held_notifications` | 8 | `src/modules/dnd/schema.ts` |
| `email.domain_auth_checks` | 15 | `src/modules/email/schema.ts` |
| `email.sending_domains` | 15 | `src/modules/email/schema.ts` |
| `experiments.experiment_events` | 14 | `src/modules/experiments/schema.ts` |
| `experiments.experiment_variants` | 12 | `src/modules/experiments/schema.ts` |
| `experiments.experiments` | 12 | `src/modules/experiments/schema.ts` |
| `i18n.locale_variants` | 12 | `src/modules/i18n/schema.ts` |
| `notification.conversation_handoffs` | 10 | `src/modules/inbox/keyword-schema.ts` |
| `notification.conversation_messages` | 13 | `src/modules/conversations/schema.ts` |
| `notification.conversations` | 17 | `src/modules/conversations/schema.ts` |
| `notification.handoff_audit` | 14 | `src/modules/inbox/keyword-schema.ts` |
| `notification.inbound_auto_responses` | 14 | `src/modules/inbox/keyword-schema.ts` |
| `notification.inbound_review_queue` | 12 | `src/modules/inbox/review-queue-schema.ts` |
| `notification.inbox_correlations` | 5 | `src/modules/inbox/correlation-schema.ts` |
| `notification.keyword_rules` | 14 | `src/modules/inbox/keyword-schema.ts` |
| `notification.message_attachments` | 12 | `src/modules/attachments/schema.ts` |
| `push.in_app_messages` | 14 | `src/modules/push/schema.ts` |
| `push.push_subscriptions` | 15 | `src/modules/push/schema.ts` |
| `scheduling.scheduled_notifications` | 15 | `src/modules/scheduling/schema.ts` |
| `segments.recipient_segments` | 11 | `src/modules/segments/schema.ts` |
| `stream.notifications` | 11 | `src/modules/stream/schema.ts` |
| `templates.prefs` | 14 | `src/modules/templates/schema.ts` |
| `templates.templates` | 19 | `src/modules/templates/schema.ts` |
| `webhook.endpoints` | 11 | `src/modules/webhook/schema.ts` |

### parking — `civitas_parking`

4 tables in 1 schema(s): `parking`.

| Schema.table | Cols | Source |
|---|---|---|
| `parking.parking_bookings` | 19 | `src/modules/bookings/schema.ts` |
| `parking.parking_facilities` | 21 | `src/modules/facilities/schema.ts` |
| `parking.parking_passes` | 19 | `src/modules/passes/schema.ts` |
| `parking.parking_violations` | 17 | `src/modules/enforcement/schema.ts` |

### parks — `civitas_parks`

4 tables in 1 schema(s): `civitas_parks`.

| Schema.table | Cols | Source |
|---|---|---|
| `civitas_parks.parks_assets` | 16 | `src/modules/assets/schema.ts` |
| `civitas_parks.parks_complaints` | 18 | `src/modules/complaints/schema.ts` |
| `civitas_parks.parks_inspections` | 16 | `src/modules/inspections/schema.ts` |
| `civitas_parks.parks_tree_requests` | 18 | `src/modules/tree_requests/schema.ts` |

### payroll — `civitas_payroll`

40 tables in 3 schema(s): `loans`, `payroll`, `statutory`.

| Schema.table | Cols | Source |
|---|---|---|
| `loans.payroll_loan_repayments` | 16 | `src/modules/loans/schema.ts` |
| `loans.payroll_loans` | 18 | `src/modules/loans/schema.ts` |
| `payroll.disbursement_file_issuances` | 21 | `src/modules/disbursement-transfers/schema.ts` |
| `payroll.disbursement_transfers` | 27 | `src/modules/disbursement-transfers/schema.ts` |
| `payroll.dsc_config` | 12 | `src/modules/dsc-config/schema.ts` |
| `payroll.exemption_ceilings` | 6 | `src/modules/fnf/schema.ts` |
| `payroll.fnf_settlements` | 46 | `src/modules/fnf/schema.ts` |
| `payroll.form16_bulk_jobs` | 12 | `src/modules/form16-pdf/schema.ts` |
| `payroll.ltc_exemptions` | 10 | `src/modules/fnf/schema.ts` |
| `payroll.nach_return_files` | 8 | `src/modules/nach-return/schema.ts` |
| `payroll.nach_return_records` | 11 | `src/modules/nach-return/schema.ts` |
| `payroll.payroll_components` | 26 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_ddo_departments` | 4 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_ddos` | 8 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_lop_ledger` | 9 | `src/modules/integration/schema.ts` |
| `payroll.payroll_opening_ytd` | 20 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_pensioners` | 23 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_runs` | 24 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_slips` | 36 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_structures` | 19 | `src/modules/payroll/schema.ts` |
| `payroll.payroll_tax_declarations` | 21 | `src/modules/tax/schema.ts` |
| `payroll.perquisite_components` | 12 | `src/modules/tax/schema.ts` |
| `payroll.posting_history` | 14 | `src/modules/posting-history/schema.ts` |
| `payroll.sponsor_bank_config` | 15 | `src/modules/sponsor-config/schema.ts` |
| `payroll.tax_declaration_windows` | 7 | `src/modules/tax/schema.ts` |
| `payroll.tax_proofs` | 21 | `src/modules/tax-proofs/schema.ts` |
| `payroll.tax_slab_config` | 11 | `src/modules/tax/schema.ts` |
| `statutory.bonus_rule_config` | 10 | `src/modules/statutory/schema.ts` |
| `statutory.gratuity_rule_config` | 9 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_epf_admin_topups` | 16 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_esi` | 15 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_gpf` | 15 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_gratuity` | 14 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_nps` | 18 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_pf` | 25 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_tds` | 15 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_tds_challan` | 19 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_tds_nonsalary` | 15 | `src/modules/statutory/schema.ts` |
| `statutory.payroll_ups_pool` | 15 | `src/modules/statutory/schema.ts` |
| `statutory.statutory_config` | 19 | `src/modules/statutory/schema.ts` |

### plugin — `civitas_plugin`

7 tables in 5 schema(s): `hooks`, `plugin`, `registry`, `sandbox`, `store`.

| Schema.table | Cols | Source |
|---|---|---|
| `hooks.plugin_hooks` | 11 | `src/modules/hooks/schema.ts` |
| `plugin.items` | 11 | `src/modules/items/schema.ts` |
| `plugin.marketplace_listings` | 12 | `src/modules/marketplace/schema.ts` |
| `plugin.marketplace_reviews` | 12 | `src/modules/marketplace/schema.ts` |
| `registry.plugins` | 13 | `src/modules/registry/schema.ts` |
| `sandbox.plugin_executions` | 14 | `src/modules/sandbox/schema.ts` |
| `store.plugin_stores` | 11 | `src/modules/store/schema.ts` |

### policy — `civitas_policy`

9 tables in 5 schema(s): `abac`, `bindings`, `policies`, `role_features`, `roles`.

| Schema.table | Cols | Source |
|---|---|---|
| `abac.rules` | 10 | `src/modules/abac/schema.ts` |
| `bindings.bindings` | 10 | `src/modules/bindings/schema.ts` |
| `bindings.breakglass` | 12 | `src/modules/bindings/schema.ts` |
| `policies.policies` | 18 | `src/modules/policies/schema.ts` |
| `policies.policy_acknowledgments` | 6 | `src/modules/policies/schema.ts` |
| `policies.policy_versions` | 8 | `src/modules/policies/schema.ts` |
| `role_features.role_feature_grants` | 13 | `src/modules/role-features/schema.ts` |
| `roles.permissions` | 11 | `src/modules/roles/schema.ts` |
| `roles.roles` | 10 | `src/modules/roles/schema.ts` |

### procurement — `civitas_procurement`

38 tables in 11 schema(s): `auction`, `grn`, `indent`, `payments`, `planning`, `po`, `procurement`, `rfq`, `security`, `tender`, `vendor`.

| Schema.table | Cols | Source |
|---|---|---|
| `auction.procurement_auctions` | 17 | `src/modules/auction/schema.ts` |
| `auction.procurement_bids` | 15 | `src/modules/auction/schema.ts` |
| `grn.procurement_grn_items` | 14 | `src/modules/grn/schema.ts` |
| `grn.procurement_grns` | 15 | `src/modules/grn/schema.ts` |
| `grn.procurement_inspections` | 12 | `src/modules/grn/schema.ts` |
| `indent.procurement_indent_items` | 14 | `src/modules/indent/schema.ts` |
| `indent.procurement_indents` | 17 | `src/modules/indent/schema.ts` |
| `indent.procurement_resolution_indent_intake` | 17 | `src/modules/resolution-intake/schema.ts` |
| `payments.procurement_advances` | 14 | `src/modules/payments/schema.ts` |
| `payments.procurement_debit_notes` | 13 | `src/modules/payments/schema.ts` |
| `planning.procurement_plan_lines` | 22 | `src/modules/planning/schema.ts` |
| `planning.procurement_plans` | 20 | `src/modules/planning/schema.ts` |
| `po.procurement_po_amendments` | 21 | `src/modules/po/schema.ts` |
| `po.procurement_po_items` | 17 | `src/modules/po/schema.ts` |
| `po.procurement_po_milestones` | 17 | `src/modules/po/schema.ts` |
| `po.procurement_pos` | 23 | `src/modules/po/schema.ts` |
| `procurement.doc_counters` | 5 | `src/shared/numbering.ts` |
| `procurement.gem_integration_refs` | 16 | `src/modules/gem/schema.ts` |
| `procurement.three_way_match` | 19 | `src/modules/three-way-match/schema.ts` |
| `procurement.three_way_match_config` | 9 | `src/modules/three-way-match/schema.ts` |
| `procurement.vendor_blacklist` | 14 | `src/modules/vendor-blacklist/schema.ts` |
| `rfq.procurement_rfq_items` | 11 | `src/modules/rfq/schema.ts` |
| `rfq.procurement_rfq_responses` | 16 | `src/modules/rfq/schema.ts` |
| `rfq.procurement_rfqs` | 18 | `src/modules/rfq/schema.ts` |
| `security.procurement_emd` | 20 | `src/modules/security/schema.ts` |
| `security.procurement_pbg` | 20 | `src/modules/security/schema.ts` |
| `tender.procurement_prebid_queries` | 16 | `src/modules/tender/docs-schema.ts` |
| `tender.procurement_tender_bids` | 21 | `src/modules/tender/schema.ts` |
| `tender.procurement_tender_corrigenda` | 16 | `src/modules/tender/docs-schema.ts` |
| `tender.procurement_tender_documents` | 16 | `src/modules/tender/docs-schema.ts` |
| `tender.procurement_tender_financial_bids` | 14 | `src/modules/tender/schema.ts` |
| `tender.procurement_tenders` | 30 | `src/modules/tender/schema.ts` |
| `vendor.procurement_empanelment` | 12 | `src/modules/vendor/schema.ts` |
| `vendor.procurement_vendor_docs` | 11 | `src/modules/vendor/schema.ts` |
| `vendor.procurement_vendor_performance_events` | 11 | `src/modules/vendor/scorecard-schema.ts` |
| `vendor.procurement_vendor_scorecards` | 18 | `src/modules/vendor/scorecard-schema.ts` |
| `vendor.procurement_vendor_show_cause` | 18 | `src/modules/vendor/scorecard-schema.ts` |
| `vendor.procurement_vendors` | 25 | `src/modules/vendor/schema.ts` |

### project — `civitas_project`

19 tables in 5 schema(s): `geo`, `progress`, `project`, `scheme`, `utilisation`.

| Schema.table | Cols | Source |
|---|---|---|
| `geo.project_geo_tags` | 14 | `src/modules/geo/schema.ts` |
| `geo.project_site_photos` | 14 | `src/modules/geo/schema.ts` |
| `progress.project_dprs` | 18 | `src/modules/progress/schema.ts` |
| `progress.project_financial_progress` | 14 | `src/modules/progress/schema.ts` |
| `progress.project_physical_progress` | 14 | `src/modules/progress/schema.ts` |
| `project.milestone_evidence` | 7 | `src/modules/project/schema.ts` |
| `project.project_baselines` | 8 | `src/modules/scheduling/baselines.ts` |
| `project.project_board_decision_intake` | 17 | `src/modules/board-intake/schema.ts` |
| `project.project_escalations` | 17 | `src/modules/escalation/schema.ts` |
| `project.project_members` | 11 | `src/modules/project/schema.ts` |
| `project.project_milestones` | 14 | `src/modules/project/schema.ts` |
| `project.project_projects` | 22 | `src/modules/project/schema.ts` |
| `project.project_tasks` | 18 | `src/modules/project/schema.ts` |
| `project.task_dependencies` | 12 | `src/modules/scheduling/schema.ts` |
| `scheme.project_fund_releases` | 18 | `src/modules/scheme/schema.ts` |
| `scheme.project_scheme_components` | 16 | `src/modules/scheme/schema.ts` |
| `scheme.project_schemes` | 21 | `src/modules/scheme/schema.ts` |
| `utilisation.project_uc_items` | 12 | `src/modules/utilisation/schema.ts` |
| `utilisation.project_uc_statements` | 17 | `src/modules/utilisation/schema.ts` |

### queue

No Drizzle table declarations parsed.

### recommendation — `civitas_recommendation`

10 tables in 1 schema(s): `recommendation`.

| Schema.table | Cols | Source |
|---|---|---|
| `recommendation.account_intelligence` | 12 | `src/modules/intelligence/schema.ts` |
| `recommendation.collateral_links` | 12 | `src/modules/collateral/schema.ts` |
| `recommendation.cross_sell_attributions` | 18 | `src/modules/measurement/schema.ts` |
| `recommendation.cross_sell_exposures` | 11 | `src/modules/measurement/schema.ts` |
| `recommendation.cross_sell_matrix` | 15 | `src/modules/matrix/schema.ts` |
| `recommendation.health_scores` | 11 | `src/modules/health/schema.ts` |
| `recommendation.predictive_scores` | 15 | `src/modules/predictive/schema.ts` |
| `recommendation.recommendation_feedback` | 13 | `src/modules/feedback/schema.ts` |
| `recommendation.recommendations` | 14 | `src/modules/nba/schema.ts` |
| `recommendation.trigger_rules` | 18 | `src/modules/triggers/schema.ts` |

### refund — `civitas_refund`

3 tables in 1 schema(s): `refund`.

| Schema.table | Cols | Source |
|---|---|---|
| `refund.refund_approvals` | 13 | `src/modules/processing/schema.ts` |
| `refund.refund_disbursements` | 17 | `src/modules/reconciliation/schema.ts` |
| `refund.refund_requests` | 20 | `src/modules/requests/schema.ts` |

### report — `civitas_report`

4 tables in 1 schema(s): `reports`.

| Schema.table | Cols | Source |
|---|---|---|
| `reports.jobs` | 18 | `src/modules/jobs/schema.ts` |
| `reports.kpis` | 15 | `src/modules/kpis/schema.ts` |
| `reports.report_templates` | 20 | `src/modules/templates/schema.ts` |
| `reports.scheduled_reports` | 15 | `src/modules/scheduled/schema.ts` |

### revenue — `civitas_revenue`

25 tables in 9 schema(s): `analytics`, `arrears`, `assessee`, `assessment`, `bbps`, `billing`, `collection`, `rates`, `revenue`.

| Schema.table | Cols | Source |
|---|---|---|
| `analytics.forecast_runs` | 14 | `src/modules/analytics/schema.ts` |
| `arrears.demand_notices` | 10 | `src/modules/arrears/schema.ts` |
| `arrears.instalment_plans` | 13 | `src/modules/arrears/schema.ts` |
| `arrears.instalments` | 9 | `src/modules/arrears/schema.ts` |
| `arrears.notice_settings` | 5 | `src/modules/arrears/schema.ts` |
| `arrears.recovery_referrals` | 14 | `src/modules/arrears/schema.ts` |
| `arrears.write_offs` | 14 | `src/modules/arrears/schema.ts` |
| `assessee.assessees` | 17 | `src/modules/assessee/schema.ts` |
| `assessment.assessments` | 13 | `src/modules/assessment/schema.ts` |
| `assessment.dcb_entries` | 13 | `src/modules/assessment/schema.ts` |
| `assessment.demands` | 19 | `src/modules/assessment/schema.ts` |
| `assessment.remissions` | 13 | `src/modules/assessment/schema.ts` |
| `bbps.bbps_transactions` | 17 | `src/modules/bbps/schema.ts` |
| `bbps.biller_config` | 9 | `src/modules/bbps/schema.ts` |
| `billing.bills` | 19 | `src/modules/billing/schema.ts` |
| `collection.adjustments` | 16 | `src/modules/collection/schema.ts` |
| `collection.receipts` | 19 | `src/modules/collection/schema.ts` |
| `collection.refunds` | 13 | `src/modules/collection/schema.ts` |
| `rates.config_proposals` | 16 | `src/modules/rate-engine/schema.ts` |
| `rates.penalty_rules` | 16 | `src/modules/rate-engine/schema.ts` |
| `rates.rate_heads` | 13 | `src/modules/rate-engine/schema.ts` |
| `rates.rate_slabs` | 16 | `src/modules/rate-engine/schema.ts` |
| `rates.rebate_rules` | 14 | `src/modules/rate-engine/schema.ts` |
| `revenue.trade_licenses` | 21 | `src/modules/trade-license/schema.ts` |
| `revenue.waivers` | 13 | `src/modules/trade-license/schema.ts` |

### roadcut — `civitas_roadcut`

4 tables in 1 schema(s): `roadcut`.

| Schema.table | Cols | Source |
|---|---|---|
| `roadcut.roadcut_applications` | 22 | `src/modules/applications/schema.ts` |
| `roadcut.roadcut_inspections` | 16 | `src/modules/inspections/schema.ts` |
| `roadcut.roadcut_permits` | 16 | `src/modules/permits/schema.ts` |
| `roadcut.roadcut_restorations` | 14 | `src/modules/restoration/schema.ts` |

### sewerage — `civitas_sewerage`

6 tables in 1 schema(s): `civitas_sewerage`.

| Schema.table | Cols | Source |
|---|---|---|
| `civitas_sewerage.sewerage_applications` | 16 | `src/modules/connections/schema.ts` |
| `civitas_sewerage.sewerage_bills` | 14 | `src/modules/billing/schema.ts` |
| `civitas_sewerage.sewerage_complaints` | 17 | `src/modules/complaints/schema.ts` |
| `civitas_sewerage.sewerage_connections` | 11 | `src/modules/connections/schema.ts` |
| `civitas_sewerage.sewerage_desludging_bookings` | 17 | `src/modules/desludging/schema.ts` |
| `civitas_sewerage.sewerage_field_records` | 16 | `src/modules/complaints/schema.ts` |

### shop — `civitas_shop`

6 tables in 1 schema(s): `shop`.

| Schema.table | Cols | Source |
|---|---|---|
| `shop.applications` | 26 | `src/modules/registrations/schema.ts` |
| `shop.permit_actions` | 10 | `src/modules/permits/schema.ts` |
| `shop.permit_directory` | 10 | `src/modules/permits/schema.ts` |
| `shop.permits` | 19 | `src/modules/permits/schema.ts` |
| `shop.renewals` | 19 | `src/modules/lifecycle/schema.ts` |
| `shop.scrutiny_records` | 14 | `src/modules/approvals/schema.ts` |

### smarttransfer — `civitas_smarttransfer`

12 tables in 1 schema(s): `smarttransfer`.

| Schema.table | Cols | Source |
|---|---|---|
| `smarttransfer.appeals` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.assignments` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.cycles` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.evidence` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.joining_records` | 4 | `src/modules/movement/schema.ts` |
| `smarttransfer.orders` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.preference_items` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.preferences` | 2 | `src/modules/movement/schema.ts` |
| `smarttransfer.relieving_records` | 4 | `src/modules/movement/schema.ts` |
| `smarttransfer.requests` | 3 | `src/modules/movement/schema.ts` |
| `smarttransfer.runs` | 4 | `src/modules/movement/schema.ts` |
| `smarttransfer.scenarios` | 2 | `src/modules/movement/schema.ts` |

### stock — `civitas_stock`

11 tables in 6 schema(s): `entry`, `eway_bill`, `item`, `ledger`, `valuation`, `warehouse`.

| Schema.table | Cols | Source |
|---|---|---|
| `entry.stock_entries` | 16 | `src/modules/entry/schema.ts` |
| `entry.stock_entry_items` | 13 | `src/modules/entry/schema.ts` |
| `entry.stock_receipts` | 10 | `src/modules/receipt/schema.ts` |
| `eway_bill.eway_bills` | 33 | `src/modules/eway-bill/schema.ts` |
| `item.stock_item_categories` | 10 | `src/modules/item/schema.ts` |
| `item.stock_items` | 16 | `src/modules/item/schema.ts` |
| `item.stock_uoms` | 9 | `src/modules/item/schema.ts` |
| `ledger.stock_ledger` | 14 | `src/modules/ledger/schema.ts` |
| `valuation.stock_valuation_rates` | 9 | `src/modules/valuation/schema.ts` |
| `warehouse.stock_locations` | 10 | `src/modules/warehouse/schema.ts` |
| `warehouse.stock_warehouses` | 11 | `src/modules/warehouse/schema.ts` |

### swm — `civitas_swm`

5 tables in 1 schema(s): `civitas_swm`.

| Schema.table | Cols | Source |
|---|---|---|
| `civitas_swm.swm_bulk_generators` | 15 | `src/modules/bulk_generators/schema.ts` |
| `civitas_swm.swm_collection_requests` | 18 | `src/modules/collection/schema.ts` |
| `civitas_swm.swm_complaints` | 17 | `src/modules/complaints/schema.ts` |
| `civitas_swm.swm_field_tasks` | 17 | `src/modules/collection/schema.ts` |
| `civitas_swm.swm_hotspots` | 13 | `src/modules/analytics/schema.ts` |

### telephony — `civitas_telephony`

10 tables in 1 schema(s): `telephony`.

| Schema.table | Cols | Source |
|---|---|---|
| `telephony.agents` | 12 | `src/modules/agents/schema.ts` |
| `telephony.broadcast_recipients` | 8 | `src/modules/broadcast/schema.ts` |
| `telephony.calls` | 28 | `src/modules/calls/schema.ts` |
| `telephony.did_mappings` | 10 | `src/modules/did/schema.ts` |
| `telephony.ivr_actions` | 12 | `src/modules/ivr/schema.ts` |
| `telephony.ivr_hits` | 12 | `src/modules/ivr/schema.ts` |
| `telephony.queues` | 11 | `src/modules/queues/schema.ts` |
| `telephony.recordings` | 13 | `src/modules/recordings/schema.ts` |
| `telephony.transcripts` | 12 | `src/modules/transcription/schema.ts` |
| `telephony.voice_broadcasts` | 19 | `src/modules/broadcast/schema.ts` |

### tenant — `civitas_tenant`

24 tables in 5 schema(s): `plans`, `quotas`, `settings`, `subscriptions`, `tenant`.

| Schema.table | Cols | Source |
|---|---|---|
| `plans.plan_prices` | 13 | `src/modules/plans/schema.ts` |
| `plans.plans` | 17 | `src/modules/plans/schema.ts` |
| `quotas.quotas` | 10 | `src/modules/quotas/schema.ts` |
| `settings.tenant_settings` | 9 | `src/modules/settings/schema.ts` |
| `subscriptions.downgrade_requests` | 19 | `src/modules/subscriptions/schema.ts` |
| `subscriptions.subscriptions` | 16 | `src/modules/subscriptions/schema.ts` |
| `tenant.code_lists` | 8 | `src/modules/code-lists/schema.ts` |
| `tenant.code_values` | 12 | `src/modules/code-lists/schema.ts` |
| `tenant.consent_artefacts` | 21 | `src/modules/consent-exchange/schema.ts` |
| `tenant.consent_holdings` | 9 | `src/modules/consent-exchange/schema.ts` |
| `tenant.consent_ledger` | 13 | `src/modules/consent-exchange/schema.ts` |
| `tenant.data_assets` | 9 | `src/modules/stewardship/schema.ts` |
| `tenant.data_domains` | 13 | `src/modules/stewardship/schema.ts` |
| `tenant.data_migrations` | 12 | `src/modules/data-migration/schema.ts` |
| `tenant.data_stewards` | 7 | `src/modules/stewardship/schema.ts` |
| `tenant.export_jobs` | 10 | `src/modules/data-migration/schema.ts` |
| `tenant.import_batches` | 15 | `src/modules/data-migration/schema.ts` |
| `tenant.org_units` | 14 | `src/modules/org-hierarchy/schema.ts` |
| `tenant.position_role_map` | 6 | `src/modules/positions/schema.ts` |
| `tenant.positions` | 14 | `src/modules/positions/schema.ts` |
| `tenant.reconciliations` | 8 | `src/modules/data-migration/schema.ts` |
| `tenant.tenant_configs` | 6 | `src/modules/tenant/schema.ts` |
| `tenant.tenant_quotas` | 8 | `src/modules/tenant/schema.ts` |
| `tenant.tenants` | 27 | `src/modules/tenant/schema.ts` |

### theme — `civitas_theme`

6 tables in 3 schema(s): `branding`, `templates`, `theme`.

| Schema.table | Cols | Source |
|---|---|---|
| `branding.tenant_branding` | 16 | `src/modules/branding/schema.ts` |
| `templates.templates` | 11 | `src/modules/templates/schema.ts` |
| `theme.brand_config` | 33 | `src/modules/tokens/schema.ts` |
| `theme.brand_presets` | 13 | `src/modules/tokens/schema.ts` |
| `theme.revisions` | 13 | `src/modules/tokens/schema.ts` |
| `theme.tokens` | 11 | `src/modules/tokens/schema.ts` |

### trade — `civitas_trade`

7 tables in 1 schema(s): `trade`.

| Schema.table | Cols | Source |
|---|---|---|
| `trade.licence_actions` | 10 | `src/modules/licences/schema.ts` |
| `trade.trade_application_events` | 9 | `src/modules/applications/schema.ts` |
| `trade.trade_applications` | 22 | `src/modules/applications/schema.ts` |
| `trade.trade_licence_directory` | 10 | `src/modules/licences/schema.ts` |
| `trade.trade_licences` | 19 | `src/modules/licences/schema.ts` |
| `trade.trade_renewals` | 20 | `src/modules/lifecycle/schema.ts` |
| `trade.trade_scrutiny_records` | 14 | `src/modules/approvals/schema.ts` |

### vendor — `civitas_vendor`

4 tables in 1 schema(s): `vendor`.

| Schema.table | Cols | Source |
|---|---|---|
| `vendor.vendor_committee_reviews` | 13 | `src/modules/committee/schema.ts` |
| `vendor.vendor_licences` | 18 | `src/modules/licences/schema.ts` |
| `vendor.vendor_registrations` | 22 | `src/modules/registrations/schema.ts` |
| `vendor.vendor_renewals` | 18 | `src/modules/lifecycle/schema.ts` |

### visitor — `civitas_visitor`

28 tables in 1 schema(s): `visitor`.

| Schema.table | Cols | Source |
|---|---|---|
| `visitor.areas` | 13 | `src/modules/location/schema.ts` |
| `visitor.badge_templates` | 16 | `src/modules/badge-print/schema.ts` |
| `visitor.blacklist_entries` | 18 | `src/modules/blacklist/schema.ts` |
| `visitor.check_ins` | 13 | `src/modules/check-in/schema.ts` |
| `visitor.config_entries` | 16 | `src/modules/config-registry/schema.ts` |
| `visitor.consent_log` | 9 | `src/modules/dpdp/schema.ts` |
| `visitor.daily_metrics` | 12 | `src/modules/analytics/schema.ts` |
| `visitor.device_audit_log` | 7 | `src/modules/device-registry/schema.ts` |
| `visitor.device_commands` | 11 | `src/modules/turnstile-control/schema.ts` |
| `visitor.device_configs` | 8 | `src/modules/device-registry/schema.ts` |
| `visitor.devices` | 29 | `src/modules/device-registry/schema.ts` |
| `visitor.digital_passes` | 21 | `src/modules/digital-pass/schema.ts` |
| `visitor.gates` | 12 | `src/modules/location/schema.ts` |
| `visitor.group_members` | 12 | `src/modules/group-visit/schema.ts` |
| `visitor.group_visits` | 12 | `src/modules/group-visit/schema.ts` |
| `visitor.locations` | 15 | `src/modules/location/schema.ts` |
| `visitor.material_passes` | 13 | `src/modules/material-pass/schema.ts` |
| `visitor.ocr_results` | 15 | `src/modules/document-scan/schema.ts` |
| `visitor.parking_slots` | 11 | `src/modules/location/schema.ts` |
| `visitor.passage_events` | 13 | `src/modules/turnstile-control/schema.ts` |
| `visitor.pii_access_log` | 7 | `src/modules/dpdp/schema.ts` |
| `visitor.print_jobs` | 14 | `src/modules/badge-print/schema.ts` |
| `visitor.recurring_passes` | 21 | `src/modules/recurring-pass/schema.ts` |
| `visitor.scan_sessions` | 8 | `src/modules/document-scan/schema.ts` |
| `visitor.security_incidents` | 13 | `src/modules/identity/schema.ts` |
| `visitor.vehicle_passes` | 14 | `src/modules/vehicle-pass/schema.ts` |
| `visitor.visit_requests` | 33 | `src/modules/visit-request/schema.ts` |
| `visitor.watchlist_entries` | 15 | `src/modules/blacklist/schema.ts` |

### workflow — `civitas_workflow`

34 tables in 1 schema(s): `workflow`.

| Schema.table | Cols | Source |
|---|---|---|
| `workflow.assignment_cursors` | 4 | `src/modules/assignment/resolver.ts` |
| `workflow.authority_limits` | 18 | `src/modules/authority/schema.ts` |
| `workflow.case_deviations` | 9 | `src/modules/case-registry/schema.ts` |
| `workflow.case_links` | 10 | `src/modules/case-links/schema.ts` |
| `workflow.cases` | 18 | `src/modules/case-registry/schema.ts` |
| `workflow.checklist_instances` | 9 | `src/modules/checklists/schema.ts` |
| `workflow.checklist_templates` | 8 | `src/modules/checklists/schema.ts` |
| `workflow.committee_decisions` | 15 | `src/modules/quorum/schema.ts` |
| `workflow.committee_votes` | 7 | `src/modules/quorum/schema.ts` |
| `workflow.consumer_attempts` | 7 | `src/modules/dlq/repo.ts` |
| `workflow.dead_letters` | 11 | `src/modules/dlq/repo.ts` |
| `workflow.decision_tables` | 14 | `src/modules/decisions/schema.ts` |
| `workflow.definition_edges` | 8 | `src/modules/definitions/schema.ts` |
| `workflow.definition_nodes` | 28 | `src/modules/definitions/schema.ts` |
| `workflow.definitions` | 13 | `src/modules/definitions/schema.ts` |
| `workflow.designer_definitions` | 12 | `src/modules/designer/schema.ts` |
| `workflow.deviation_requests` | 14 | `src/modules/deviations/schema.ts` |
| `workflow.dmn_tables` | 14 | `src/modules/dmn/schema.ts` |
| `workflow.entity_closures` | 16 | `src/modules/closure/schema.ts` |
| `workflow.entity_comments` | 11 | `src/modules/comments/schema.ts` |
| `workflow.instance_finalizations` | 12 | `src/modules/finalization/schema.ts` |
| `workflow.instances` | 20 | `src/modules/instances/schema.ts` |
| `workflow.message_subscriptions` | 12 | `src/modules/messages/schema.ts` |
| `workflow.responsibility_matrix` | 9 | `src/modules/assignment/schema.ts` |
| `workflow.role_members` | 6 | `src/modules/assignment/resolver.ts` |
| `workflow.signal_subscriptions` | 9 | `src/modules/messages/schema.ts` |
| `workflow.substitution_rules` | 9 | `src/modules/assignment/schema.ts` |
| `workflow.task_forwards` | 9 | `src/modules/forwarding/schema.ts` |
| `workflow.task_sla_pauses` | 8 | `src/modules/sla/schema.ts` |
| `workflow.tasks` | 29 | `src/modules/tasks/schema.ts` |
| `workflow.transition_history` | 11 | `src/modules/history/schema.ts` |
| `workflow.workbaskets` | 10 | `src/modules/workbaskets/schema.ts` |
| `workflow.workflow_delegations` | 10 | `src/modules/delegations/schema.ts` |
| `workflow.working_calendars` | 12 | `src/modules/sla/schema.ts` |

### works — `civitas_works`

51 tables in 1 schema(s): `works`.

| Schema.table | Cols | Source |
|---|---|---|
| `works.account_compilations` | 9 | `src/modules/billing/schema.ts` |
| `works.administrative_approvals` | 17 | `src/modules/approval/schema.ts` |
| `works.assets` | 11 | `src/modules/masters/schema.ts` |
| `works.authorities` | 7 | `src/modules/masters/schema.ts` |
| `works.awards` | 23 | `src/modules/tender/schema.ts` |
| `works.bill_items` | 12 | `src/modules/billing/schema.ts` |
| `works.bill_recoveries` | 13 | `src/modules/billing/schema.ts` |
| `works.bills` | 20 | `src/modules/billing/schema.ts` |
| `works.boq_items` | 20 | `src/modules/boq/schema.ts` |
| `works.contractor_classes` | 6 | `src/modules/masters/schema.ts` |
| `works.contractor_ratings` | 8 | `src/modules/contractor/schema.ts` |
| `works.contractors` | 18 | `src/modules/contractor/schema.ts` |
| `works.deduction_rates` | 10 | `src/modules/billing/schema.ts` |
| `works.divisions` | 7 | `src/modules/masters/schema.ts` |
| `works.financial_targets` | 7 | `src/modules/execution/schema.ts` |
| `works.issue_description_types` | 6 | `src/modules/masters/schema.ts` |
| `works.issue_observations` | 7 | `src/modules/execution/schema.ts` |
| `works.issue_types` | 5 | `src/modules/masters/schema.ts` |
| `works.material_coefficients` | 10 | `src/modules/boq/schema.ts` |
| `works.measurement_books` | 13 | `src/modules/billing/schema.ts` |
| `works.measurements` | 15 | `src/modules/billing/schema.ts` |
| `works.physical_completions` | 7 | `src/modules/execution/schema.ts` |
| `works.physical_targets` | 18 | `src/modules/execution/schema.ts` |
| `works.pre_tenders` | 28 | `src/modules/tender/schema.ts` |
| `works.programs` | 5 | `src/modules/masters/schema.ts` |
| `works.proposer_types` | 5 | `src/modules/masters/schema.ts` |
| `works.publication_levels` | 5 | `src/modules/masters/schema.ts` |
| `works.quotation_items` | 7 | `src/modules/tender/schema.ts` |
| `works.quotations` | 10 | `src/modules/tender/schema.ts` |
| `works.recapitulation` | 12 | `src/modules/boq/schema.ts` |
| `works.repair_types` | 6 | `src/modules/masters/schema.ts` |
| `works.schedule_a_items` | 10 | `src/modules/boq/schema.ts` |
| `works.schemes` | 6 | `src/modules/masters/schema.ts` |
| `works.scope_progress` | 11 | `src/modules/execution/schema.ts` |
| `works.scopes` | 7 | `src/modules/masters/schema.ts` |
| `works.sr_items` | 10 | `src/modules/masters/schema.ts` |
| `works.technical_sanctions` | 19 | `src/modules/approval/schema.ts` |
| `works.tender_types` | 6 | `src/modules/masters/schema.ts` |
| `works.tenders` | 12 | `src/modules/tender/schema.ts` |
| `works.user_departments` | 6 | `src/modules/masters/schema.ts` |
| `works.work_closures` | 7 | `src/modules/execution/schema.ts` |
| `works.work_coa_mappings` | 10 | `src/modules/proposal/schema.ts` |
| `works.work_description_types` | 6 | `src/modules/masters/schema.ts` |
| `works.work_issues` | 12 | `src/modules/execution/schema.ts` |
| `works.work_office_mappings` | 9 | `src/modules/proposal/schema.ts` |
| `works.work_photos` | 11 | `src/modules/execution/schema.ts` |
| `works.work_proposals` | 42 | `src/modules/proposal/schema.ts` |
| `works.work_scopes` | 9 | `src/modules/execution/schema.ts` |
| `works.work_splits` | 9 | `src/modules/proposal/schema.ts` |
| `works.work_sub_types` | 7 | `src/modules/masters/schema.ts` |
| `works.work_types` | 6 | `src/modules/masters/schema.ts` |

---

## 3. Hand-maintained reference (curated prose)

> ⚠ ASSUMPTION: Part 3 is hand-written prose carried forward from v0.1.0 (kept in `docs/DATABASE-SCHEMA.curated.md`). It was NOT regenerated and may lag the source; where it conflicts with Parts 1–2 (e.g. database/service counts), Parts 1–2 win. In particular, v0.1.0's statement that `gateway` owns no database is superseded: ecosystem.config.js declares `civitas_gateway` and `services/gateway-service/migrations` exists.

> Carried forward from DATABASE-SCHEMA.md v0.1.0 (hand-written). Headings demoted one level. Not regenerated.

### 2. Schema Organization Within a Database

A service groups its tables into **per-module PostgreSQL schemas**, plus the two mandatory infra schemas:

- Domain schemas — one per functional module (e.g. `gl`, `budget`, `leave`).
- `_outbox` — transactional outbox rows pending relay publication.
- `_inbox` — dedup ledger for consumed events (exactly-once effect).

#### Common infra tables (present in every `civitas_<service>`)

**`_outbox.messages`**

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | outbox row id |
| topic | varchar(128) | event topic `{service}.{aggregate}.{pastTense}` |
| event_type | varchar(128) | event type |
| tenant_id | uuid | tenant scope (RLS) |
| actor_id | uuid | acting user |
| correlation_id | varchar(64) | request correlation id |
| schema_version | varchar(16) | topic schema version captured at enqueue (default `1.0`) |
| payload | jsonb | serialized event |
| created_at | timestamptz | insertion time (ordering) |
| published_at | timestamptz null | set when relay publishes |

(Source: `packages/outbox/src/index.ts` and `services/*/migrations/0001_init.sql`. In services that applied the partitioning migration, e.g. identity `0016_partition_outbox.sql`, the table is monthly-partitioned on `created_at`. Published rows are purged after a retention window, default 7 days.)

**`_inbox.processed`**

| Column | Type | Notes |
|---|---|---|
| message_id | uuid PK | dedup key; `INSERT ... ON CONFLICT DO NOTHING` |
| processed_at | timestamptz | first-seen timestamp |

(The table is `message_id`-only: there is **no** `tenant_id` or `topic` column; see `packages/outbox/src/index.ts` and the note in `contract-service/migrations/0016_outbox_inbox_rls.sql`. A sibling `_inbox.command_results` table records per-command terminal outcomes.)

---

### 3. Major Service Schemas

The following covers the highest-traffic services. Relationships are described as text (FK direction shown with `→`).

#### identity — `civitas_identity`
Schemas: `auth`, `rbac`, `session`.

- `auth.user` — id, tenant_id, keycloak_sub, email, status.
- `rbac.role` — id, tenant_id, name.
- `rbac.user_role` — user_id → `auth.user`, role_id → `rbac.role` (many-to-many).
- `rbac.permission` — id, code; `rbac.role_permission` maps role_id → permission_id.
- `session.session` — id, user_id → `auth.user`, issued_at, expires_at.

#### tenant — `civitas_tenant`
Schemas: `org`, `config`.

- `org.tenant` — id, name, tier (`pool` | `silo`), status.
- `org.unit` — id, tenant_id, parent_id → `org.unit` (self-referential org tree).
- `config.setting` — tenant_id, key, value (jsonb).
- `plans.plan_prices` (migration 0036, schema `plans`) — **tenant-scoped, ENABLE + FORCE ROW LEVEL SECURITY** (`tenant_isolation_policy`). Effective-dated price list, close-and-insert: id (PK), tenant_id, subject_kind CHECK (plan/addon), subject_key (plan code or catalogue module id), billing_cycle (`plans.billing_cycle`), currency CHECK (INR only), amount_minor bigint CHECK >= 0 (paise, net of GST), gst_rate_bps CHECK 0-10000, effective_from, effective_to (NULL = open), note, created_at, created_by. UNIQUE (tenant_id, subject_kind, subject_key, billing_cycle, effective_from); partial unique index allows one open-ended row per subject and cycle. Guard trigger `trg_plan_prices_guard` refuses DELETE and every UPDATE except closing an open price once. 0036 also adds nullable `plans.plans.catalogue_modules` jsonb (NULL = derive from enabled_modules).

#### finance — `civitas_finance`
Schemas: `gl`, `budget`, `treasury`, `payments`, `org`.

- `gl.account` — id, tenant_id, code, type (asset/liability/income/expense).
- `gl.journal` — id, tenant_id, posted_at; `gl.journal_line` — journal_id → `gl.journal`, account_id → `gl.account`, debit BigInt, credit BigInt.
- `budget.head` — id, tenant_id, code, fiscal_year.
- `budget.allocation` — head_id → `budget.head`, amount BigInt.
- `treasury.account` — bank account records; `payments.voucher` — voucher_id, amount BigInt, status; `payments.disbursement` — voucher_id → `payments.voucher`.
- Emits `finance.budget.created`; consumes payroll disbursement events.

#### hrms — `civitas_hrms`
Schemas: `employee`, `leave`, `attendance`, `gpf`, `pension`, `disciplinary`, `claims`, `recruitment`, `contracts`.

- `employee.employee` — id, tenant_id, code, name, unit_id, manager_id, functional_manager_id (dotted-line/matrix), project_manager_id (project-based matrix), fitness_status varchar(16) default 'pending' CHECK (pending/fit/unfit/restricted/exempt).
- `leave.leave_type`, `leave.leave_balance` (employee_id → `employee.employee`), `leave.leave_request` (employee_id, type_id → `leave.leave_type`, status).
- `gpf.account` — employee_id → `employee.employee`, opening_balance BigInt; `gpf.transaction`.
- `pension.case` — employee_id, retirement_date, status.
- `disciplinary.case`, `claims.claim`, `recruitment.vacancy` / `recruitment.application`.
- `recruitment.hrms_job_openings` — vacancy master (id, tenant_id, ref_no, title, department_id, vacancies, status, posted_at, closes_at, version, …). `disclose_rejection_reason` boolean (default false, R-RA-0118): when true a candidate-facing rejection notice may include the high-level reason CATEGORY only — never internal scores, remarks, or ranks. Fail-closed default (disclose nothing unless the vacancy explicitly opts in).
- `recruitment.hrms_screening_overrides` — id, tenant_id, application_id, job_opening_id, from_decision, to_decision, reason_code, reason, status (pending/approved/rejected/cancelled, default pending), original_screened_by, requested_by, requested_at, decided_by, decided_at, decision_note, version. Maker-checker override of a screening decision (R-RA-0111): one admin requests, a DIFFERENT admin (separation of duties — approver != requester and != original screener) approves/rejects; only on approval is `recruitment.hrms_applications.screening_decision` changed. Partial unique index on (tenant_id, application_id) WHERE status = 'pending' — at most one pending request per application.
- `recruitment.hrms_interview_comms` — id, tenant_id, interview_id, application_id, comm_type (invite/reminder/reschedule/cancel), channel (email/sms/stub), status (queued/stubbed), message, scheduled_for, created_at, created_by. Append-only interview communications log (R-RA-0142): one row per candidate comm. Delivery is behind `FEATURE_INTERVIEW_COMMS_ENABLED` — when on the comm is queued to the outbox (status queued, event `hrms.interview.comm.dispatch`); when off it is recorded as a stub (channel stub, status stubbed) with no real send. Messages are candidate-facing only (no internal scores/remarks). Indexed on (tenant_id, interview_id, created_at).
- `recruitment.hrms_interview_responses` — id, tenant_id, interview_id, application_id, response_type (confirm/reschedule_request), status (confirmed/pending/approved/declined), preferred_date, preferred_time, reason, from_date, from_time, decided_by, decided_at, decision_note, created_at, created_by, version. Candidate interview self-service response (R-RA-0143): a `confirm` is terminal (status confirmed); a `reschedule_request` starts pending and is approved/declined by HR under maker-checker. Partial unique index on (tenant_id, interview_id) WHERE status = 'pending' enforces at most one open reschedule request per interview. Indexed on (tenant_id, interview_id, created_at).
- `recruitment.hrms_interview_recordings` — id, tenant_id, interview_id, application_id, kind (recording/transcript), storage_key, consent_given (default false), consent_reference (nullable, pointer to the external DPDP consent artefact backing consent_given), consent_by, consent_at, retention_until, status (active/deleted, default active), deleted_at, deleted_by, object_purged_at (nullable, set when the storage-seam object bytes are actually purged — distinct from the soft-delete flip so the purge job is idempotent/auditable), created_at, created_by, version. Interview recording / transcript with consent + retention (R-RA-0152): only the object-store key is stored (bytes live behind the storage seam). Consent is mandatory before a recording may be used; `retention_until` drives the purge job; erasure is a soft-delete (status deleted + deleted_at/deleted_by) per DPDP right to erasure. Indexed on (tenant_id, interview_id, created_at); partial index on (tenant_id, retention_until) WHERE status = 'active' drives the retention purge.
- `recruitment.hrms_application_fees` — id, tenant_id, application_id, job_opening_id, amount_minor (bigint paise, default 0, CHECK >= 0), currency (default INR), status (exempt/pending/paid/refunded, default pending), exemption_reason (nullable), provider (none/manual/gateway, default none), payment_ref (nullable), paid_at (nullable), created_at, created_by, updated_at, updated_by, version. Recruitment application fee (R-RA-0099): one fee record per application — exempt (amount 0 + exemption_reason), pending, paid (manual/offline reference, or gateway when the online payment seam is wired), or refunded. Online gateway payment is an external seam; `provider` records which rail settled the fee. Unique index on (tenant_id, application_id) enforces one fee per application; indexed on (tenant_id, job_opening_id, status).
- `attendance.hrms_attendance_locks` — id, tenant_id, period (char(7) YYYY-MM), status (locked/open, default locked), reason, locked_by, locked_at, version. Unique index on (tenant_id, period). Payroll cut-off / attendance period lock (DEF-AT-001, T&A-ATM-0247): once a period is locked, attendance marking and regularisation for dates in that month are rejected (422 ATTENDANCE_LOCKED) until re-opened.
- `contracts.hrms_contracts` — id, tenant_id, employee_id, contract_no (unique per tenant), start_date, end_date, terms JSONB, renewal_count, status (draft/active/expiring/expired/renewed/terminated/escalated), previous_contract_id, version. Partial unique index on (tenant_id, employee_id) WHERE status = 'active'.
- `contracts.hrms_contract_renewals` — id, tenant_id, contract_id, renewal_number, initiated_by, status (pending_approval/approved/rejected/budget_insufficient/cancelled), new_end_date, original_terms JSONB, new_terms JSONB, approval_chain JSONB, approved_by, rejected_by, rejection_reason, budget_ref, new_contract_id, version. Partial unique index on (tenant_id, contract_id) WHERE status = 'pending_approval'.
- `contracts.hrms_contract_notifications` — id, tenant_id, contract_id, milestone (integer), sent_at. Unique constraint on (tenant_id, contract_id, milestone) for deduplication.
- `contracts.hrms_contract_config` — id, tenant_id (unique), reminder_milestones JSONB, approval_chain JSONB, auto_separation_enabled boolean, scheduler_time_utc, version.
- `contracts.hrms_contract_seq` — tenant_id (PK), next_val integer. Sequential contract number generator per tenant.
- Emits `hrms.leave.approved`; on leave approval, payroll and finance react.
- Emits `hrms.contract.*` events (created, renewed, expired, escalated, separated); consumes `contractRenewalDecided` from workflow-service.

##### `workforce_core` schema (SmartTransfer OS — Workforce Core, ST-M01-07)

Added by migration `0201_workforce_core.sql`. Its own schema so it is liftable to a package/service later (D-ST-23). Spec §4; D-ST-01 (canonical Post + effective-dated Occupancy), D-ST-02 (office = HRMS department tree, by id), D-ST-03 (cadre master + employee-cadre link + cadre-wise seniority). Every table carries `tenant_id`, `version`, audit columns, a leading `tenant_id` index, and ENABLE + FORCE ROW LEVEL SECURITY with a `tenant_isolation` policy (USING + WITH CHECK) via a schema-local fail-closed `workforce_core.current_tenant_id()`. No cross-service foreign keys — `office_id`, `designation_id`, `employee_id` reference other domains by id only (D-ST-10).

- `workforce_core.cadre` — cadre master; `parent_cadre_id` self-reference (hierarchical), `code` (unique per tenant), `name`, `external_code` (Mode B mapping), `status` (active/merged/abolished). D-ST-03.
- `workforce_core.employee_cadre` — employee→cadre link + cadre-wise seniority: `employee_id` (by id), `cadre_id`, `seniority_date`, optional `seniority_rank`, `status`. Partial unique indexes: one active membership per employee; one active rank per cadre. D-ST-03.
- `workforce_core.post` — sanctioned position: `post_no` (unique per tenant), `office_id` (HRMS department/office node, by id), `designation_id`, `cadre_id`, `grade_pay_level`, `reservation_tag`, `attributes` jsonb, `status` (sanctioned/frozen/abolished). D-ST-01/02.
- `workforce_core.post_occupancy` — effective-dated `[effective_from, effective_to)` occupancy with `charge_type` (substantive/acting/additional/in_charge). Two `EXCLUDE USING gist` (btree_gist) constraints enforce, over the half-open daterange, (a) at most one substantive holder per post and (b) an employee is substantively in at most one post at any instant (spec §4). Adjacent ranges do not overlap and are allowed; non-substantive charges may coexist. D-ST-01.
- `workforce_core.posting_ledger` — append-only effective-dated posting history, enforced by a trigger — DELETE/TRUNCATE and any UPDATE other than closing an open span (effective_to NULL → date) are rejected; tenure counts distinct days (overlapping or touching spans never double-count) (`employee_id`, `office_id`, `post_id`, `charge_type`, `effective_from`, `effective_to`, `order_ref`). Tenure is derivable; no employee row is overwritten. "Live behind a flag" (M01 exit criterion 2): the schema exists now, and `WORKFORCE_CORE_LEDGER_ENABLED` (default off, `src/modules/workforce-core/config.ts`) gates the `applyPosting` writer added in ST-M01-09. D-ST-01.
- Read model (functions + view, SECURITY INVOKER so RLS still applies): `workforce_core.service_tenure_days(employee, as_of)` (total substantive days, inclusive), `workforce_core.current_station_tenure_days(employee, as_of)` (days in the current substantive posting), `workforce_core.v_current_posting` (current substantive posting per employee + running tenure).
- No events, no write path, no backfill in ST-M01-07 (those are ST-M01-09 / ST-M01-08). Columns depending on PROPOSED decisions (holds D-ST-16; payroll/DDO D-ST-13/14) are deliberately absent.

#### payroll — `civitas_payroll`
Schemas: `run`, `component`, `payslip`, `bank`.

- `run.payroll_run` — id, tenant_id, period, status.
- `component.earning` / `component.deduction` — code, amount BigInt.
- `payslip.payslip` — run_id → `run.payroll_run`, employee_id, gross BigInt, net BigInt.
- `bank.mandate` — employee_id, account, ifsc.
- Consumes `hrms.leave.approved` (loss of pay), emits disbursement commands to finance.

#### procurement — `civitas_procurement`
Schemas: `tender`, `bid`, `award`, `vendor`.

- `vendor.vendor` — id, tenant_id, name, gstin.
- `tender.tender` — id, tenant_id, ref_no, status.
- `bid.bid` — tender_id → `tender.tender`, vendor_id → `vendor.vendor`, amount BigInt.
- `award.award` — tender_id, bid_id → `bid.bid`.
- Emits `procurement.tender.awarded`; contract service reacts to create the contract.

#### inventory — `civitas_inventory`
Schema: `inventory`.

- `inventory.items` / `inventory.categories` / `inventory.uoms` — item master, HSN/GST classification, reorder levels, standard unit cost in paise.
- `inventory.stores` / `inventory.bins` — physical storage locations.
- `inventory.movements` / `inventory.movement_lines` / `inventory.stock_ledger` / `inventory.stock_balances` — stock movement and on-hand balance tracking.
- `inventory.batches` / `inventory.serial_numbers` — batch and serial tracking.
- `inventory.cost_layers` — FIFO/WAVG costing layers.
- `inventory.cycle_counts` — physical vs system count reconciliation with supervisor approval.
- `inventory.reservations` — stock allocated against an indent/PO but not yet issued.
- `inventory.goods_returns` — returned/rejected items with QC gate (qcStatus, disposition).
- `inventory.three_way_matches` — PO × GRN × Invoice verification outcomes; gates payment authorisation via `payment_blocked`. `grn_id`, `po_id`, `invoice_id` are plain uuids (no cross-database FK — see §6).
- `inventory.store_receipt_notes` — id, tenant_id, grn_id (plain uuid, no cross-database FK — see §6), store_officer_id, received_at, remarks, status (`draft` | `signed`, CHECK-constrained), created_at. Store Receipt Note (SRN): GFR Rule 149 requires a signed SRN before payment against a GRN is authorised. Unique on (tenant_id, grn_id) — one SRN per GRN. The three-way-match consumer checks `status = 'signed'` before publishing `payment.released`; absent or draft publishes `payment.blocked` with `reason: 'SRN_MISSING'`.
- Emits `srn.created` / `srn.signed` (consumed by the matching module); consumes GRN acceptance state from procurement-service events.

#### workflow — `civitas_workflow`
Schemas: `definition`, `instance`, `task`.

- `definition.workflow` — id, tenant_id, key, version, dag (jsonb of steps).
- `instance.instance` — id, definition_id → `definition.workflow`, status, context (jsonb).
- `task.task` — instance_id → `instance.instance`, assignee, state (pending/approved/rejected).
- Consumes `workflow.instance.create`, emits `workflow.instance.created` and per-task events; drives approvals for leave, tenders, disposals.

#### audit — `civitas_audit`
Schemas: `log`.

- `log.event` — id, tenant_id, actor, action, resource, occurred_at, detail (jsonb).
- Append-only. Subscribes broadly to `*.{pastTense}` events across services to build an immutable audit trail.

#### admin — `civitas_admin` (composition catalogue)
Schema: `composition` (plus many other admin schemas not detailed here).

- `composition.module_registry` — **GLOBAL reference data, NO tenant_id → NO RLS** (same rationale as a currency lookup; see §2 and migration 0025's header). The licensable-module dependency graph: id (PK), name, layer, is_core, cluster, hard_deps text[], soft_deps text[], **pending_hard_deps text[]** (migration 0059: hard edges declared by the catalogue that are effective only with `MODULE_SOURCE=catalogue`), screens text[], sort_order. Migration **0059** also adds the 17 municipal Sec5 modules and the code-verified dependency corrections (source: `packages/schemas/src/module-catalogue.ts`). Seeded by migrations 0025 (HR base), 0026 (full ERP, 34 modules), **0050** which adds the legacy gateway-gated modules `telephony`, `meeting`, `court`, `visitor`, `billing` (cluster `services`, so the grandfather backfill can entitle them), and **0049** which adds `workforce_core` (deps org, config) and `smarttransfer` (deps workforce_core, workflow, audit), cluster `workforce` (D-ST-23/01/02/03).
- `composition.module_bundle` — **GLOBAL reference data, NO RLS.** One-click cluster SKUs: code (PK), label, subtitle, module_ids text[], sort_order. 0049 adds the `smarttransfer_standalone` bundle (`{smarttransfer}`).
- `composition.org_profile` — **GLOBAL reference data, NO RLS.** Onboarding profiles: code (PK), label, subtitle, rule_packs jsonb, terminology jsonb, statutory jsonb, reservation, default_modules text[], sort_order. 0049 adds the `smarttransfer_standalone` profile whose default_modules is exactly `{smarttransfer}` (resolver folds in workforce_core + core kernel only — no leave/payroll/recruitment).
- `composition.tenant_entitlement` — **tenant-scoped, ENABLE + FORCE ROW LEVEL SECURITY** (`tenant_isolation` policy, migration 0025). The persisted source-of-truth is the tenant's USER picks (source='user'); core + hard-deps are derived on read. tenant_id, module_id → `composition.module_registry(id)`, source CHECK (user/dep/core/grandfather — `grandfather` rows are written by migration 0050's backfill and read as the tenant's selections until its first explicit edit rewrites them as `user`), audit columns. PK (tenant_id, module_id). Written by the composition routes and by the **plan-to-composition applier** (`admin.composition.apply_plan` command → consumer: markProcessed + guarded write + `audit.event.record` in one tx, ST-M01-03).
- `composition.tenant_profile` — **tenant-scoped, ENABLE + FORCE ROW LEVEL SECURITY.** tenant_id (PK), profile_code → `composition.org_profile(code)`, applied_at, applied_by, version.
- `composition.plan_apply_requests` (migration 0060) — **tenant-scoped, ENABLE + FORCE ROW LEVEL SECURITY** (`tenant_isolation`). Maker-checker queue for applying a sold plan: id (PK), tenant_id, plan_id, plan_code, module_ids text[] (taken from the stored plan), user_module_ids text[] (resolved), profile_code, status CHECK (pending/applied/rejected), requested_by, requested_at, decided_by, decided_at, decision_reason, previous_user_modules text[]. CHECKs: decided_by set iff not pending; decided_by <> requested_by; reject needs a reason of 5+ chars. Partial unique index allows one pending request per tenant.
- Emits `admin.composition.applied` and `audit.event.record` when a plan is applied; no cross-service FK — module_registry/org_profile are reference data every service composes from.

#### estab — `civitas_estab`
Schemas: `post`, `posting`, `seniority`, `quarters`, `fleet`.

- `post.post` — sanctioned posts (id, tenant_id, grade, cadre).
- `posting.posting` — employee_id (from hrms), post_id → `post.post`, from_date, to_date.
- `seniority.list` — cadre-wise seniority ordering.
- `quarters.estab_quarters` — quarter inventory (id, tenant_id, quarter_no, quarter_type, category, address, locality, carpet_area_sqft, status, condition, org_unit, version).
- `quarters.estab_quarter_allotments` — allotment workflow (id, tenant_id, quarter_id → `quarters.estab_quarters`, employee_ref, eligibility_score, waitlist_position, status, allotted_at/by, occupied_at, vacation_due_date, vacated_at, version).
- `quarters.estab_licence_fee_rates` — effective-dated monthly licence-fee schedule (id, tenant_id, quarter_type, pay_level, monthly_minor BigInt, currency, effective_from/to, version).
- `quarters.estab_overstay_penalties` — overstay penalty records (id, tenant_id, allotment_id → `quarters.estab_quarter_allotments`, employee_ref, penalty_days, daily_rate_minor BigInt, multiplier, total_minor BigInt, status, version).
- `fleet.fuel_logs` — refuelling events (id, tenant_id, vehicle_id, log_date, fuel_type, litres numeric(10,2), cost_minor BigInt, currency, odometer_km, pump_name, receipt_ref, version).
- `fleet.trip_logs` — trip/log-book (id, tenant_id, vehicle_id, driver_id, trip_date, start_odometer, end_odometer, start_time, end_time, purpose, passenger_name, route, status, version).
- `fleet.vehicle_documents` — permits/insurance/PUC/fitness (id, tenant_id, vehicle_id, doc_type, doc_number, issued_at, valid_from, valid_until, issuer, amount_minor BigInt, currency, status, reminder_sent, version).
- `fleet.driver_roster` — driver shift assignments (id, tenant_id, driver_id, vehicle_id, shift_date, shift_type, status, version).

#### grant — `civitas_grant`
Schemas: `scheme`, `sanction`, `utilization`.

- `scheme.scheme` — id, tenant_id, name, fiscal_year, ceiling BigInt.
- `sanction.sanction` — scheme_id → `scheme.scheme`, beneficiary, amount BigInt, status.
- `utilization.uc` — sanction_id → `sanction.sanction`, utilized BigInt (utilization certificate).

#### asset — `civitas_asset`
Schemas: `register`, `lifecycle`, `depreciation`, `maintenance`, `insurance`, `enterprise`.

- `register.asset` — id, tenant_id, tag, category, acquired_at, cost BigInt.
- `depreciation.entry` — asset_id → `register.asset`, period, amount BigInt.
- `lifecycle.asset_disposals` — asset_id, method, status; emits `asset.disposal.decided` after `asset.disposal.file_decided` command.
- `lifecycle.condemnation_surveys` — id, tenant_id, asset_id, survey_date, surveyed_by, condition, estimated_repair_cost_minor BigInt, recommendation, status, version.
- `lifecycle.condemnation_recommendations` — id, tenant_id, survey_id, asset_id, committee_members JSONB, decision, reserve_value_minor BigInt, floor_value_minor BigInt, status, version.
- `lifecycle.asset_auctions` — id, tenant_id, asset_id, recommendation_id, reserve_value_minor BigInt, highest_bid_minor BigInt, sale_proceeds_minor BigInt, finance_receipt_ref, status, version.
- `maintenance.ticket` — asset_id, schedule.

#### citizen — `civitas_citizen`
Schemas: `rti`, `grievance`, `service`, `application`, `catalogue`, `eligibility`, `documents`, `fee`, `issuance`, `appeal`, `discovery`.

- `rti.request` — id, tenant_id, applicant, subject, status.
- `rti.transfer` — request_id → `rti.request`, to_unit; emits `citizen.rti.transferred` after `citizen.rti.transfer`.
- `grievance.grievance` — id, applicant, category, status.
- `service.application` — citizen service delivery requests.

**Service delivery — SVC-081..090 (migrations `0015`/`0016`; every table tenant_id + FORCE RLS via `portal.current_tenant_id()`):**
- `catalogue.service_definitions` — **SVC-081** versioned service catalogue: owner, linked eligibility rule-set / fee schedule / issuance type, required-docs checklist, SLA, channels, forms, outputs. Maker-checker + immutable-per-version publish; emits `citizen.catalogue.published`.
- `application.citizen_applications` (+ `tracking_no`, `channel`, `assisted_by`, `acknowledged_at`), `application.application_drafts` — **SVC-082** online + assisted intake: draft save/resume, acknowledgement with unique tracking number, channel attribution (portal/counter/mobile/assisted).
- `eligibility.rule_sets` (versioned, maker-checker publish), `eligibility.evaluations` — **SVC-083** configurable entitlement rules → reasoned outcome (eligible / refer-manual / not-eligible); emits `citizen.eligibility.ruleset_published`.
- `documents.submissions` — **SVC-084** upload + DigiLocker-gated intake (env-gated: `provider_unconfigured`, no fake success), checklist sourced from catalogue, verify/reject/deficiency-memo/resubmission; emits `citizen.document.verified`.
- `fee.schedules`, `fee.payments`, `fee.refunds` — **SVC-085** fee calc + exemptions, online (gateway env-gated → honest `pending`) + offline receipt, refund (maker-checker), reconciliation; emits `citizen.payment.requested`, `citizen.receipt.issued`.
- `issuance.counters`, `issuance.certificates`, `issuance.certificate_events` — **SVC-086** certificate/licence/permit issuance: maker-checker approval, gapless number, HMAC seal + public token/QR verify (no auth), validity + amend/renew/revoke; emits `citizen.certificate.issued`, `citizen.certificate.revoked`.
- `appeal.appeals`, `appeal.hearings` — **SVC-089** appeal/review/revision: filing-window validation, appellate authority, records transfer, hearing, order (maker-checker prepare≠issue), remand; emits `citizen.appeal.filed`, `citizen.appeal.decided`.
- `discovery.consents`, `discovery.matches` — **SVC-090** consent-gated proactive discovery: run eligibility rules against a citizen profile → likely-eligible services → notify + assisted enrolment; emits `notification.send`, `citizen.discovery.service_discovered`.

> Runtime note: `citizen_svc` currently holds `BYPASSRLS`, so the FORCE-RLS policies above are a defence-in-depth backstop; tenant isolation is enforced at the app layer via tenant-scoped `WHERE` (`findByIdTx(id, tenantId)`).

#### billing — `civitas_billing`
Schemas: `checkout`, `invoice`, `subscription`.

- `checkout.session` — id, tenant_id, amount BigInt, status; command `billing.checkout.verify` → event `billing.checkout.verified`.
- `invoice.invoice` — session_id → `checkout.session`, number, total BigInt.
- `subscription.subscription` — tenant_id, plan, period.

#### journey — `civitas_journey`
Schemas: `journey`.

- `journey.journeys` — id, tenant_id, name varchar(200), status varchar(24) (draft/active/paused/archived, default draft), trigger_config jsonb (event/schedule/segment-entry trigger definition), steps jsonb (ordered list of step definitions), version int, created_at, updated_at, created_by, updated_by. Multi-step campaign orchestration blueprints. Indexed on (tenant_id) and (tenant_id, status).
- `journey.journey_executions` — id, tenant_id, journey_id → `journey.journeys`, profile_id (CDP golden profile, cross-service identifier — no FK), status varchar(24) (enrolled/in_progress/completed/exited, default enrolled), current_step_index int (default 0, CHECK >= 0), enrolled_at, completed_at (set on completed/exited), version int, created_at, updated_at, created_by, updated_by. Per-profile enrollment + progress through a journey; state machine enrolled → in_progress → completed / exited (terminal). Indexed on (tenant_id, enrolled_at DESC), (tenant_id, journey_id), (tenant_id, profile_id), (tenant_id, status); partial unique index on (tenant_id, journey_id, profile_id) WHERE status IN ('enrolled','in_progress') allows at most one in-flight enrollment per profile per journey while permitting re-enrollment after a terminal run.
- `journey.step_executions` — id, tenant_id, journey_id → `journey.journeys`, profile_id, step_index int, status varchar(24) (pending/executing/completed/failed/skipped, default pending), executed_at (nullable until the step runs), created_at, updated_at, created_by, updated_by, version int. Per-step execution log; state machine pending → executing → completed / failed / skipped (all terminal). `step_index` is validated against the length of the journey's `steps` jsonb array at the route boundary, so an out-of-bounds index is rejected as a **400** `INVALID_STEP_INDEX` rather than persisted. Step types (send_notification/wait/condition_check/api_call) are likewise validated in `steps/domain.ts` — they are not stored on the row, only on the journey's step definition.
- `journey.triggers` — id, tenant_id, journey_id → `journey.journeys`, trigger_type varchar(32) (event_based/time_based/segment_entry), config jsonb (default `{}`), status varchar(24) (active/paused/inactive, default active), created_at, updated_at, created_by, updated_by, version int. Conditions that enroll profiles into a journey. `config` requirements are type-dependent and enforced in `triggers/domain.ts` — event_based needs `eventName`, time_based needs `schedule` (cron), segment_entry needs `segmentId`; a mismatch is a **400** `INVALID_CONFIG`. Only `active` triggers match incoming events; soft-delete sets `status = 'inactive'`.
- Emits `journey.journey.created`, `journey.journey.started`, `journey.execution.enrolled`, `journey.trigger.created`, `journey.step.completed`.

#### works — `civitas_works`
Schema: `works`.

**Masters (17 lookup/reference tables):**
- `works.authorities` — id, tenant_id, name, code, level, active, version.
- `works.work_types` — id, tenant_id, name, code, active, version.
- `works.work_sub_types` — id, tenant_id, work_type_id → `works.work_types`, name, code, active, version.
- `works.proposer_types` — id, tenant_id, name, active, version.
- `works.programs` — id, tenant_id, name, active, version.
- `works.publication_levels` — id, tenant_id, name, active, version.
- `works.repair_types` — id, tenant_id, program_id → `works.programs`, name, active, version.
- `works.schemes` — id, tenant_id, name, sponsor, active, version.
- `works.scopes` — id, tenant_id, work_type_id → `works.work_types`, name, unit, active, version.
- `works.tender_types` — id, tenant_id, name, rate_type, active, version.
- `works.user_departments` — id, tenant_id, name, demand_number, active, version.
- `works.contractor_classes` — id, tenant_id, name, description, active, version.
- `works.issue_types` — id, tenant_id, name, active, version.
- `works.issue_description_types` — id, tenant_id, issue_type_id → `works.issue_types`, name, active, version.
- `works.assets` — id, tenant_id, code, name, type, district, taluka, chainage, cost BigInt, active, version.
- `works.work_description_types` — id, tenant_id, work_type_id → `works.work_types`, keyword, active, version.
- `works.sr_items` — id, tenant_id, zone, sr_year, item_code, description, unit, rate BigInt, active, version.

**Domain tables (proposals, approvals, BoQ, tender, execution, billing):**
- `works.work_proposals`, `works.work_coa_mappings`, `works.work_office_mappings`, `works.work_splits`
- `works.administrative_approvals`, `works.technical_sanctions`, `works.financial_targets`
- `works.boq_items`, `works.schedule_a_items`, `works.material_coefficients`, `works.recapitulation`
- `works.tenders`, `works.pre_tenders`, `works.quotations`, `works.quotation_items`, `works.awards`
- `works.work_scopes`, `works.scope_progress`, `works.work_issues`, `works.issue_observations`, `works.work_photos`, `works.physical_targets`, `works.physical_completions`
- `works.measurement_books`, `works.measurements`, `works.bills`, `works.bill_items`, `works.bill_recoveries`, `works.account_compilations`, `works.work_closures`

---

### 4. Migration Conventions

- Migrations are authored with **Drizzle ORM 0.30** and materialized as **numbered SQL files** under each service's `migrations/` directory (e.g. `0001_init.sql`, `0002_add_leave_balance.sql`).
- Migrations are **additive and idempotent**: prefer `CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, and guarded policy creation so re-running is safe.
- Numbering is strictly increasing; migrations apply in order and are never edited after release — a follow-up numbered migration corrects a prior one.
- Each service migrates its **own** database only; there are no cross-database migrations.

```mermaid
flowchart LR
  A[Drizzle schema.ts] -->|generate| B[migrations/NNNN_*.sql]
  B -->|apply in order| C[(civitas_service DB)]
  C --> D[domain schemas + _outbox + _inbox]
```

---

### 5. RLS Policy Overview

Every tenant-scoped table uses the same isolation pattern:

```sql
-- Helper (created once per database)
CREATE OR REPLACE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE AS
  $$ SELECT current_setting('app.tenant_id', true)::uuid $$;

-- Per table
ALTER TABLE leave.leave_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave.leave_request FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON leave.leave_request
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
```

- `current_tenant_id()` reads the **`app.tenant_id` GUC**, which the service sets per request via `SET LOCAL app.tenant_id = '<tenant>'` inside a tenant-scoped transaction.
- `USING` filters reads; `WITH CHECK` prevents writing rows for another tenant.
- `FORCE ROW LEVEL SECURITY` ensures the policy applies even to the table owner.
- `_outbox.messages` is `tenant_id`-scoped; `_inbox.processed` is keyed by `message_id` only (no `tenant_id` column), so it carries no per-tenant RLS policy.
- **Silo tier** tenants get a dedicated database; RLS still applies but the tenant set is a single tenant.

---

### 6. Cross-Service Referential Integrity

Because each service owns its own database, **there are no cross-database foreign keys**. References to entities owned by another service (e.g. payroll referencing an hrms `employee_id`) are stored as **plain identifiers** and kept consistent through events:

- hrms emits employee lifecycle events; payroll/estab project the minimal fields they need into their own tables.
- Integrity across services is **eventual**, reconciled by the outbox→event→inbox pipeline, not enforced by the database engine.

#### revenue — `civitas_revenue`
Schemas: `rates`, `assessee`, `billing`, `bbps`, `collection`.

- `rates.rate_heads` — id, tenant_id, code varchar(64), name, category varchar(64) (property_tax/water/sewerage/etc.), unit_of_measure, is_active boolean, version. Unique: (tenant_id, code).
- `rates.rate_slabs` — id, tenant_id, rate_head_id → `rates.rate_heads`, slab_type varchar(16) (flat/band/ad_valorem), band_from BigInt, band_to BigInt, rate_value BigInt (paise or bps depending on slab_type), effective_from date, effective_to date, unit_of_measure, is_active, version.
- `rates.penalty_rules` — id, tenant_id, rate_head_id → `rates.rate_heads`, interest_type (simple/compound), annual_rate_bps int, grace_days int, cap_months int (nullable = uncapped), rounding_mode (round_half_up/floor/ceil), is_active, version.
- `rates.rebate_rules` — id, tenant_id, rate_head_id → `rates.rate_heads`, rebate_type (early_payment/category), discount_bps int, valid_until_days_before_due int, is_active, version.
- `assessee.assessees` — property/tax assessees (id, tenant_id, registration details).
- `billing.bills` — demand/bill generation (id, tenant_id, amount BigInt).
- `bbps.biller_config`, `bbps.bbps_transactions` — BBPS integration.
- `collection.collections` — payment collections.
- Port 3038, gateway prefix `/api/v1/revenue`.
- Emits `revenue.rate_head.created`, `revenue.bill.generated`; consumes `finance.bank_statement.reconciled`.

#### loyalty — `civitas_loyalty`
Schemas: `loyalty`. Points are `bigint` throughout and are serialised to JSON as **decimal strings** (never numbers) so values above 2^53 survive round-tripping — the same money-precision rule the rest of the suite applies to paise.

- `loyalty.programs` — id, tenant_id, name varchar(200), status varchar(24) (draft/active/suspended/archived, default draft), earn_ratio bigint (default 100 — points earned per ₹1 / 100 paise), expiry_days int (nullable = points never expire), tier_config jsonb (default `{}`), version int, created_at, updated_at, created_by, updated_by. Program lifecycle state machine in `programs/domain.ts`: draft → active | archived, active → suspended | archived, suspended → active | archived; archived is terminal. Only draft and active programs are editable (422 `NOT_EDITABLE` otherwise).
- `loyalty.enrolments` — id, tenant_id, program_id → `loyalty.programs`, profile_id (CDP golden profile, cross-service identifier — no FK), status varchar(24) (active/suspended/cancelled, default active), tier varchar(50) (default `base`, denormalised from the current tier assignment), points_balance bigint (default 0 — spendable), lifetime_points bigint (default 0 — cumulative, drives tier evaluation), enrolled_at, created_at, updated_at, created_by, updated_by, version int. A profile holds at most one non-cancelled enrolment per program. Balance moves are optimistic-locked on `version`, so a concurrent accrue/redeem loses rather than double-spends (409 `VERSION_CONFLICT`).
- `loyalty.accruals` — id, tenant_id, enrolment_id → `loyalty.enrolments`, points bigint, source varchar(100), source_ref varchar(200), tx_type varchar(50) (purchase/bonus/referral/promotion/adjustment, default purchase), expires_at (nullable = never expires; computed from the program's `expiry_days`), accrual_date, created_at, created_by. Append-only points ledger: an accrual credits both `points_balance` and `lifetime_points` in the same transaction as the insert.
- `loyalty.redemptions` — id, tenant_id, enrolment_id → `loyalty.enrolments` (nullable), points bigint, reward_type varchar(50), status varchar(24) (pending/fulfilled/cancelled/voided/expired, default pending), redeemed_at, voided_at, void_reason varchar(500), created_at, updated_at, created_by, updated_by, version int. Redeeming debits `points_balance` (never `lifetime_points`, so a redemption cannot demote a tier). Only pending and fulfilled redemptions may be voided (422 `VOID_INVALID`); a void restores the points to `points_balance` and records a mandatory reason for audit. Indexed on (tenant_id, enrolment_id) and (tenant_id, status).
- `loyalty.tier_definitions` — id, tenant_id, program_id → `loyalty.programs`, name varchar(100), level int (higher = better), min_points_threshold bigint (default 0), benefits jsonb (default `{}`), version int, created_at, updated_at. Thresholds must ascend with `level` (`validateTierThresholds`); that ordering is enforced in the app layer, not by a CHECK constraint.
- `loyalty.tier_assignments` — id, tenant_id, enrolment_id → `loyalty.enrolments`, tier_definition_id → `loyalty.tier_definitions`, assigned_at, expires_at, version int, created_at, updated_at. Append-only tier history. Re-evaluation compares `enrolments.lifetime_points` against the program's definitions and writes a new row **only when the resulting tier differs**, so the evaluate endpoint is idempotent.
- Emits `loyalty.program.created`, `loyalty.points.accrued`, `loyalty.points.redeemed`, `loyalty.tier.changed`.

#### catalogue — `civitas_catalogue`
Schemas: `catalogue`.

- `catalogue.products` — id, tenant_id, name varchar(200), description varchar(2000), line_id uuid (level-1 grouping — product line, e.g. Savings/Loans/Insurance), family_id uuid (level-2 grouping within a line), parent_id uuid (direct parent for sub-products and variants), lifecycle_status varchar(32) (draft/active/suspended/withdrawn/closed_to_new_business, default draft), effective_from date, effective_to date, regulatory_metadata jsonb (default `{}` — circular refs, IRDAI/RBI product codes), created_at, updated_at, created_by, updated_by, version int. The 4-level hierarchy (line → family → product → variant) is expressed by the three nullable parent columns rather than a `level` column: the tree endpoint derives level from node depth. Lifecycle transitions and metadata editability are validated in `products/domain.ts` (422 `INVALID_TRANSITION` / `NOT_EDITABLE`). Soft-delete moves the row to `withdrawn`; rows are never hard-deleted.
- `catalogue.product_availability` — id, tenant_id, product_id → `catalogue.products`, circle_id, region_id, office_id (all nullable — omitting all three records tenant-wide availability), available int (default 1, boolean-as-int at the storage layer), created_at, updated_at, created_by, updated_by, version int. Geographic availability entries; part of the product's published shape, so writes also emit `catalogue.product.updated`.
- `catalogue.rates` — id uuid PK, tenant_id uuid, product_id uuid, effective_date date (start of effective period, inclusive), effective_to date (end of effective period, inclusive; NULL = open-ended / still current), rate_value bigint (minor units — paise/cents), source varchar(128), created_at timestamptz, updated_at timestamptz, created_by uuid, updated_by uuid, version int. `rate_value` is serialised to JSON as a **decimal string** (bigint precision); the API field name on the request side is `rateValueMinor`.
- `catalogue.bundles` — id, tenant_id, name varchar(200), description varchar(2000), component_product_ids jsonb (array of product ids, default `[]`), pricing_approval_required boolean (default false), status varchar(24) (active/inactive/deleted, default active), created_at, updated_at, created_by, updated_by, version int. Component products are stored as a jsonb id array rather than a join table, so referential integrity is app-enforced: every component must exist and be `active` at write time (`validateBundleComponents`, 422 `INVALID_COMPONENTS`). A bundle already in flight is **not** re-validated when a component is later withdrawn — that drift is deliberate so historic bundles stay readable. Soft-delete sets `status = 'deleted'`.
- `catalogue.eligibility_rules` — id, tenant_id, product_id → `catalogue.products`, rule_type varchar(64), criteria jsonb (default `{}`), status varchar(24) (default active), created_at, updated_at, created_by, updated_by, version int. Per-product access-control rules evaluated by the eligibility check endpoint.
- Emits `catalogue.product.created`, `catalogue.product.updated`, `catalogue.product.deleted`, `catalogue.rate.created`, `catalogue.rate.updated`, `catalogue.bundle.created`, `catalogue.bundle.updated`, `catalogue.bundle.deleted`; consumed by billing-service for rate validation.

#### field — `civitas_field`
Schema: `field`. Offline-first field task management, GPS-verified visits, route optimization. Every table is tenant-scoped with ENABLE + FORCE RLS on the `app.tenant_id` GUC (migration `0001_field_foundation.sql`). Status/operation domains are validated in the app layer (zod at the route boundary + module `domain.ts`) rather than by CHECK constraints.

- `field.tasks` — id, tenant_id, assignee_id (nullable until assigned), task_type varchar(64), title varchar(256), description, status varchar(24) (unassigned/assigned/in_progress/completed/cancelled, default unassigned), priority int (default 3), latitude/longitude numeric(10,7) (GPS target), address, due_date (SLA tracking), completed_at, cancelled_at, metadata jsonb, created_at, updated_at, created_by, updated_by, version. Indexed on (tenant_id), (tenant_id, assignee_id), (tenant_id, status), (tenant_id, due_date).
- `field.visits` — id, tenant_id, task_id → `field.tasks(id)`, agent_id, check_in_latitude/longitude + check_out_latitude/longitude numeric(10,7), check_in_at, check_out_at, duration_minutes int (computed on check-out), outcome varchar(24), notes, photos jsonb (array of object-store keys, default `[]`), created_at, updated_at, created_by, updated_by, version. Indexed on (tenant_id), (tenant_id, task_id), (tenant_id, agent_id).
- `field.route_plans` — id, tenant_id, assignee_id, route_date date, status varchar(24) (draft/optimized/active/completed/cancelled, default draft), waypoints jsonb (default `[]`), optimized_order jsonb (waypoint index order after optimization, default `[]`), total_distance_km numeric(8,2), estimated_duration_minutes int, created_at, updated_at, created_by, updated_by, version. Indexed on (tenant_id) and (tenant_id, assignee_id, route_date).
- `field.sync_queue` — id, tenant_id, agent_id, entity_type varchar(32), entity_id, operation varchar(16) (create/update/delete), payload jsonb, client_timestamp timestamptz (device clock at capture), client_version int (default 1, the base version used for conflict detection), status varchar(24) (pending/processed/failed, default pending), attempts int (default 0), last_error, processed_at, created_at, updated_at. Offline operations captured on-device and replayed server-side. Conflict resolution (`sync/domain.ts`) compares `client_version` against the server row's `version` and applies a per-operation strategy — create → client-wins, delete → server-wins, update → field-level merge. The syncable-entity allow-list (task/visit/route) is enforced by `validateSyncBatch`, so adding a new syncable entity needs no migration. Indexed on (tenant_id), (tenant_id, agent_id, status) for backlog drain, and (tenant_id, agent_id, processed_at) which backs the `getChangesSince` pull watermark query.

#### recommendation — `civitas_recommendation`
Schema: `recommendation`. NBA (Next Best Action) engine, cross-sell matrix, account health scoring, and model feedback. Every table is tenant-scoped with ENABLE + FORCE RLS on the `app.tenant_id` GUC (migration `0001_recommendation_foundation.sql`).

Status/action domains are validated in the app layer (zod at the route boundary + each module's `domain.ts`) rather than by CHECK constraints, matching the field-service convention.

- `recommendation.recommendations` — id, tenant_id, profile_id (CDP golden profile, cross-service identifier — no FK), recommendation_type varchar(64), product_id (nullable), channel varchar(64) (web/mobile/call-centre…), score numeric(5,4) (confidence 0.0000–1.0000), status varchar(24) (served → accepted/rejected/expired, default served; state machine in `nba/domain.ts`), served_at, created_at, updated_at, created_by, updated_by, version. Log of recommendations served to a profile. Indexed on (tenant_id), (tenant_id, profile_id), (tenant_id, profile_id, served_at DESC), (tenant_id, status).
- `recommendation.cross_sell_matrix` — id, tenant_id, trigger_product_id, recommended_product_id, segment varchar(64), channel varchar(64), priority int (default 0), weight_bps int (default 0, XS-001), effective_from timestamptz (nullable, XS-001), effective_to timestamptz (nullable, XS-001), created_at, updated_at, created_by, updated_by, version. Product-to-product recommendation rules, optionally narrowed by segment/channel. **weight_bps is basis points (10000 = 100%)**, not money and not a float — it is a ratio used as a tie-break after `priority`, so an int round-trips exactly through JSON as a number without the string-on-the-wire convention money columns use. CHECK `ck_cross_sell_matrix_weight_bps_range` keeps it in 0..10000. **Effective dating is a half-open window [effective_from, effective_to)** with NULL meaning "live since forever" / "never expires", so a cell ending at T and one starting at T never overlap; the same rule is applied in SQL (`matrix/repo.ts` `listEffectiveForTriggers`) and in the domain (`matrix/domain.ts` `isEffectiveAt`), and CHECK `ck_cross_sell_matrix_effective_window` refuses a window that ends at or before it starts. Both CHECKs are defence in depth behind the route validators, which return 422 first. Indexed on (tenant_id), (tenant_id, trigger_product_id), (tenant_id, priority DESC), (tenant_id, trigger_product_id, priority DESC, weight_bps DESC, id) — the last one serves the ranked companion lookup directly from the index, with the date predicates left as residual filters.
- `recommendation.health_scores` — id, tenant_id, account_id, score int (composite 0–100, banded in `health/domain.ts`), factors jsonb (contributing factors with individual weights, default `{}`), computed_at, created_at, updated_at, created_by, updated_by, version. Append-only account relationship-health history. Indexed on (tenant_id), (tenant_id, account_id), (tenant_id, account_id, computed_at DESC).
- `recommendation.recommendation_feedback` — id, tenant_id, recommendation_id (references a served recommendation; no FK constraint), action varchar(24) (accepted/rejected), reason varchar(500) (nullable at the database level), recorded_at, created_at, updated_at, created_by, updated_by, version. Acceptance/rejection signal captured when a user acts on a served recommendation. **A rejection must carry a reason** — rejection reasons are the only negative training signal available to the model, so an unexplained rejection is treated as invalid input rather than persisted. That rule is enforced only in the app layer today (`modules/feedback/domain.ts` `validateFeedback` + the route zod `refine`); there is no database CHECK backing it, so any future consumer or backfill that bypasses the route must re-apply the check itself. Indexed on (tenant_id), (tenant_id, recommendation_id), (tenant_id, recorded_at DESC).
- Emits `recommendation.nba.served`, `recommendation.nba.accepted`, `recommendation.nba.rejected`, `recommendation.health.updated`. Consumes no external events today (`CONSUMED_EVENTS` is empty).

#### ai-agent — `civitas_ai_agent`
Schema: `ai_agent`. Conversational agents, copilot turns, guardrail rules, and the AI governance audit trail.

**DPDP Act 2023 — redaction at write time.** Every free-text column in this schema (`messages.content`, `copilot_turns.prompt`, `ai_audit_log.input` / `.output`) stores the **guardrail-sanitised** form of the text, never the raw input. Redaction happens before the insert, not on read, so no API surface and no future consumer can recover the original personal data. Treat these columns as already-anonymised.

- `ai_agent.agent_definitions` — id, tenant_id, name varchar(200), skills jsonb (array of skill descriptors, default `[]`), tools jsonb (array of tool descriptors, default `[]`), status varchar(24) (active/paused/archived, default active), version int, created_at, updated_at, created_by, updated_by. Only `active` agents accept invocations (422 `AGENT_NOT_INVOCABLE`); `archived` is terminal. `skills` drives handoff target selection — the handoff route picks the best-matching active agent for a required skill (422 `NO_HANDOFF_TARGET` when none matches).
- `ai_agent.conversations` — id, tenant_id, channel_id, profile_id (CDP golden profile; defaults to the calling actor on the first turn), status varchar(24) (active/ended, default active), language varchar(8) (default `en`), started_at, ended_at, created_at, updated_at, created_by, updated_by, version int. `ended` is terminal.
- `ai_agent.messages` — id, tenant_id, conversation_id → `ai_agent.conversations`, role varchar(16), content text (**guardrail-sanitised**), tokens int (estimated), created_at, created_by, updated_by, version int. Conversation transcript.
- `ai_agent.copilot_turns` — id, tenant_id, user_id, prompt text (**guardrail-sanitised**), response text (nullable — the model call is asynchronous, so a freshly written turn has no response yet), source_citations jsonb, model varchar(64), tokens int, latency_ms int, created_at, updated_at, created_by, updated_by, version int.
- `ai_agent.guardrail_rules` — id, tenant_id, name varchar(200), rule_type varchar(32) (pii/profanity/prompt_injection/topic_block/max_length), pattern varchar(500), config jsonb (default `{}`), severity varchar(16) (low/medium/high/critical, default medium), status varchar(24) (active/disabled, default active), created_at, updated_at, created_by, updated_by, version int. `rule_type` is **immutable** after creation (the update route does not accept it) because changing it would silently invalidate the rule's pattern/config. Soft-delete disables rather than removes the row, so historical audit entries stay explainable. Only `active` rules are evaluated.
- `ai_agent.ai_audit_log` — id, tenant_id, agent_id → `ai_agent.agent_definitions` (nullable — chat and copilot turns are not agent-scoped), action varchar(100) (e.g. `chat.send`, `agent.invoke`, `guardrails.check`, `guardrails.rule_update`), input text (**redacted**), output text (**redacted**), blocked boolean (default false), reason varchar(500) (why it was blocked), created_at, created_by, updated_by, version int. Append-only. Backs the governance audit / summary / dashboard endpoints; block-rate is computed as `blocked / total`, returning 0 for an empty trail rather than dividing by zero.
- Emits `ai.agent.paused`, `ai.handoff.triggered`, `ai.conversation.started`, `ai.turn.completed`.

---

*For messaging contracts and per-service routes see `SERVICES.md`; for the overall architecture see `ARCHITECTURE.md`.*
