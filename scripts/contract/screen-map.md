# Screen Contract Map

Generated: 2027-01-02T11:00:27.100Z

**Summary:** 393 WIRED | 0 MISSING | 0 MISMATCH | 632 NO_LOADER | 0 FABRICATED_DATA

| module | screen | loader | apiPath | upstream | route? | table? | status |
|--------|--------|--------|---------|----------|--------|--------|--------|
| admin | /admin/api-monitoring | getSAApiMonitoring | /api/v1/admin/api-monitoring | admin → /v1/admin/api-monitoring | ✓ `/v1/admin/api-monitoring` | ✓ | ✅ WIRED |
| admin | /admin/audit-log | getAdminAuditLogEntries | /api/v1/admin/audit-logs | admin → /v1/admin/audit-logs | ✓ `/v1/admin/audit-logs` | ✓ | ✅ WIRED |
| admin | /admin/bulk-scan/[batchId] | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/links | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/new | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/profiles | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/review/[batchId]/[fileId] | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/review | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/search | — | — | — | — | — | — NO_LOADER |
| admin | /admin/bulk-scan/settings | — | — | — | — | — | — NO_LOADER |
| admin | /admin/config | — | — | — | — | — | — NO_LOADER |
| admin | /admin/devices | — | — | — | — | — | — NO_LOADER |
| admin | /admin/discovery | getAdminDiscovery | /api/v1/admin/discovery/services | admin → /v1/admin/discovery/services | ✓ `/v1/admin/discovery/services` | ✓ | ✅ WIRED |
| admin | /admin/editions | getSAEditions | /api/v1/admin/editions | admin → /v1/admin/editions | ✓ `/v1/admin/editions` | ✓ | ✅ WIRED |
| admin | /admin/entitlements | getSAEntitlements | /api/v1/admin/entitlements | admin → /v1/admin/entitlements | ✓ `/v1/admin/entitlements` | ✓ | ✅ WIRED |
| admin | /admin/feature-flags | getAdminFeatureFlagsManage | /api/v1/admin/feature-flags/manage | admin → /v1/admin/feature-flags/manage | ✓ `/v1/admin/feature-flags/manage` | ✓ | ✅ WIRED |
| admin | /admin/gateway-config | — | — | — | — | — | — NO_LOADER |
| admin | /admin/gateway-routes | — | — | — | — | — | — NO_LOADER |
| admin | /admin/gateways | getSAGateways | /api/v1/admin/gateways | admin → /v1/admin/gateways | ✓ `/v1/admin/gateways` | ✓ | ✅ WIRED |
| admin | /admin/integrations | — | — | — | — | — | — NO_LOADER |
| admin | /admin/integrations/platform | — | — | — | — | — | — NO_LOADER |
| admin | /admin/invoices/[id] | getAdminInvoiceDetail | /api/v1/billing/invoices/:param | billing → /v1/billing/invoices/:param | ✓ `/v1/billing/invoices/:id` | ✓ | ✅ WIRED |
| admin | /admin/invoices/[id] | getInvoiceOpsData | /api/v1/billing/invoices/:param/offline-payments | billing → /v1/billing/invoices/:param/offline-payments | ✓ `/v1/billing/invoices/:id/offline-payments` | ✓ | ✅ WIRED |
| admin | /admin/invoices/new | — | — | — | — | — | — NO_LOADER |
| admin | /admin/invoices | getSAInvoices | /api/v1/billing/invoices | billing → /v1/billing/invoices | ✓ `/v1/billing/invoices` | ✓ | ✅ WIRED |
| admin | /admin/metering | getSAMetering | /api/v1/billing/metering | billing → /v1/billing/metering | ✓ `/v1/billing/metering` | ✓ | ✅ WIRED |
| admin | /admin/metering | getUsageQuotas | /api/v1/admin/usage | admin → /v1/admin/usage | ✓ `/v1/admin/usage` | ✓ | ✅ WIRED |
| admin | /admin/onboarding | getSAOnboarding | /api/v1/admin/onboarding | admin → /v1/admin/onboarding | ✓ `/v1/admin/onboarding` | ✓ | ✅ WIRED |
| admin | /admin/operators | getSAOperators | /api/v1/admin/operators | admin-operators → /identity/operators/ | ✓ `/identity/operators` | ✓ | ✅ WIRED |
| admin | /admin/org | getAdminOrgUnits | /api/v1/admin/org-hierarchy | admin → /v1/admin/org-hierarchy | ✓ `/v1/admin/org-hierarchy` | ✓ | ✅ WIRED |
| admin | /admin | — | — | — | — | — | — NO_LOADER |
| admin | /admin/plan-pricing | — | — | — | — | — | — NO_LOADER |
| admin | /admin/platform/integrations | — | — | — | — | — | — NO_LOADER |
| admin | /admin/role-features | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| admin | /admin/role-features | getRoleFeatureGrants | /api/v1/policy/role-features | policy-v1 → /v1/policy/role-features | ✓ `/v1/policy/role-features` | ✓ | ✅ WIRED |
| admin | /admin/roles | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| admin | /admin/roles | getAdminPermissionsList | /api/v1/admin/permissions | admin → /v1/admin/permissions | ✓ `/v1/admin/permissions` | ✓ | ✅ WIRED |
| admin | /admin/sa-dashboard | getSADashboard | /api/v1/admin/sa-dashboard | admin → /v1/admin/sa-dashboard | ✓ `/v1/admin/sa-dashboard` | ✓ | ✅ WIRED |
| admin | /admin/sa-dashboard | getSAOperationsSnapshot | /api/v1/admin/operations | admin → /v1/admin/operations | ✓ `/v1/admin/operations` | ✓ | ✅ WIRED |
| admin | /admin/scheduled-jobs | getAdminScheduledJobs | /api/v1/admin/scheduled-jobs | admin → /v1/admin/scheduled-jobs | ✓ `/v1/admin/scheduled-jobs` | ✓ | ✅ WIRED |
| admin | /admin/scheduled-jobs | getAdminScheduledJobTargets | /api/v1/admin/scheduled-jobs/targets | admin → /v1/admin/scheduled-jobs/targets | ✓ `/v1/admin/scheduled-jobs/targets` | ✓ | ✅ WIRED |
| admin | /admin/settings | getAdminTenantDetail | /api/v1/admin/tenants/:param | admin → /v1/admin/tenants/:param | ✓ `/v1/admin/tenants/:id` | ✓ | ✅ WIRED |
| admin | /admin/settings | getAdminSettings | /api/v1/admin/settings | admin → /v1/admin/settings | ✓ `/v1/admin/settings` | ✓ | ✅ WIRED |
| admin | /admin/tech-admin | getSATechAdmin | /api/v1/admin/health/services | admin → /v1/admin/health/services | ✓ `/v1/admin/health/services` | ✓ | ✅ WIRED |
| admin | /admin/tenant-provision | — | — | — | — | — | — NO_LOADER |
| admin | /admin/tenants/[id] | getAdminTenantDetail | /api/v1/admin/tenants/:param | admin → /v1/admin/tenants/:param | ✓ `/v1/admin/tenants/:id` | ✓ | ✅ WIRED |
| admin | /admin/tenants/[id] | getAdminTenantModules | /api/v1/admin/tenants/:param/config | admin → /v1/admin/tenants/:param/config | ✓ `/v1/admin/tenants/:id/config` | ✓ | ✅ WIRED |
| admin | /admin/tenants/[id] | getAdminTenantLifecycleRequests | /api/v1/admin/tenants/:param/lifecycle-requests | admin → /v1/admin/tenants/:param/lifecycle-requests | ✓ `/v1/admin/tenants/:id/lifecycle-requests` | ✓ | ✅ WIRED |
| admin | /admin/tenants/[id] | getAdminTenantApprovalPolicy | /api/v1/admin/tenants/:param/approval-policy | admin → /v1/admin/tenants/:param/approval-policy | ✓ `/v1/admin/tenants/:id/approval-policy` | ✓ | ✅ WIRED |
| admin | /admin/tenants | getSATenants | /api/v1/tenants | tenant → /v1/tenants/ | ✓ `/v1/tenants` | ✓ | ✅ WIRED |
| admin | /admin/users | getAdminUsersPage | /api/v1/admin/users/search | admin-users → /identity/users/search | ✓ `/identity/users/:id` | ✓ | ✅ WIRED |
| admin | /admin/users | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| ai | /ai/agents | — | — | — | — | — | — NO_LOADER |
| ai | /ai/chat/[id] | getChatConversation | /api/v1/ai/chat/:param | ai → /v1/ai/chat/:param | ✓ `/v1/ai/chat/:conversationId` | ✓ | ✅ WIRED |
| ai | /ai/chat/[id] | getChatTranscript | /api/v1/ai/chat/:param/history | ai → /v1/ai/chat/:param/history | ✓ `/v1/ai/chat/:conversationId/history` | ✓ | ✅ WIRED |
| ai | /ai/chat | getChatConversations | /api/v1/ai/chat | ai → /v1/ai/chat | ✓ `/v1/ai/chat` | ✓ | ✅ WIRED |
| ai | /ai/chat | getChatConversationCounts | /api/v1/ai/chat | ai → /v1/ai/chat | ✓ `/v1/ai/chat` | ✓ | ✅ WIRED |
| ai | /ai/copilot/[id] | getCopilotTurn | /api/v1/ai/copilot/turns/:param | ai → /v1/ai/copilot/turns/:param | ✓ `/v1/ai/copilot/turns/:id` | ✓ | ✅ WIRED |
| ai | /ai/copilot | getCopilotTurns | /api/v1/ai/copilot/turns | ai → /v1/ai/copilot/turns | ✓ `/v1/ai/copilot/turns` | ✓ | ✅ WIRED |
| ai | /ai/governance | — | — | — | — | — | — NO_LOADER |
| ai | /ai/guardrails | — | — | — | — | — | — NO_LOADER |
| ai | /ai | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ai-insights | getAnalyticsAiInsights | /api/v1/analytics/ai-insights | analytics → /v1/analytics/ai-insights | ✓ `/v1/analytics/ai-insights` | ✓ | ✅ WIRED |
| analytics | /analytics/dashboards/[id] | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/dashboards | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/data-warehouse | getAnalyticsDataWarehouse | /api/v1/analytics/data-warehouse | analytics → /v1/analytics/data-warehouse | ✓ `/v1/analytics/data-warehouse` | ✓ | ✅ WIRED |
| analytics | /analytics/kpi | getAnalyticsKpis | /api/v1/analytics/kpis | analytics → /v1/analytics/kpis | ✓ `/v1/analytics/kpis` | ✓ | ✅ WIRED |
| analytics | /analytics/list | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/anomalies | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/inventory | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/leads | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/projects | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/subscriptions | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/ml-insights/tickets | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics | — | — | — | — | — | — NO_LOADER |
| analytics | /analytics/queries | — | — | — | — | — | — NO_LOADER |
| approvals | /approvals | — | — | — | — | — | — NO_LOADER |
| assets | /assets/[id] | getAssetById | /api/v1/asset/assets/:param | asset → /v1/assets/assets/:param | ✓ `/v1/assets/assets/:id` | ✓ | ✅ WIRED |
| assets | /assets/[id] | getAssetLocations | /api/v1/asset/locations | asset → /v1/assets/locations | ✓ `/v1/assets/locations` | ✓ | ✅ WIRED |
| assets | /assets/bulk-import | — | — | — | — | — | — NO_LOADER |
| assets | /assets/condemnation | — | — | — | — | — | — NO_LOADER |
| assets | /assets/dashboard | getAssetDashboard | /api/v1/asset/dashboard | asset → /v1/assets/dashboard | ✓ `/v1/assets/dashboard` | ✓ | ✅ WIRED |
| assets | /assets/depreciation | — | — | — | — | — | — NO_LOADER |
| assets | /assets/fixed-assets | — | — | — | — | — | — NO_LOADER |
| assets | /assets/fleet/devices | — | — | — | — | — | — NO_LOADER |
| assets | /assets/fleet/maintenance | — | — | — | — | — | — NO_LOADER |
| assets | /assets/fleet | — | — | — | — | — | — NO_LOADER |
| assets | /assets/fleet/vehicles | — | — | — | — | — | — NO_LOADER |
| assets | /assets/infra | getInfraAssets | /api/v1/asset/assets | asset → /v1/assets/assets | ✓ `/v1/assets/assets` | ✓ | ✅ WIRED |
| assets | /assets/insurance/[id] | — | — | — | — | — | — NO_LOADER |
| assets | /assets/insurance/claims/[id] | — | — | — | — | — | — NO_LOADER |
| assets | /assets/insurance/claims | — | — | — | — | — | — NO_LOADER |
| assets | /assets/insurance | — | — | — | — | — | — NO_LOADER |
| assets | /assets/leases | — | — | — | — | — | — NO_LOADER |
| assets | /assets/list | — | — | — | — | — | — NO_LOADER |
| assets | /assets/locations | — | — | — | — | — | — NO_LOADER |
| assets | /assets/maintenance/new | — | — | — | — | — | — NO_LOADER |
| assets | /assets/maintenance | getAssetMaintenance | /api/v1/asset/maintenance | asset → /v1/assets/maintenance | ✓ `/v1/assets/maintenance` | ✓ | ✅ WIRED |
| assets | /assets | — | — | — | — | — | — NO_LOADER |
| assets | /assets/projects | — | — | — | — | — | — NO_LOADER |
| assets | /assets/register | getAssetCategories | /api/v1/asset/categories | asset → /v1/assets/categories | ✓ `/v1/assets/categories` | ✓ | ✅ WIRED |
| assets | /assets/register | getAssetLocations | /api/v1/asset/locations | asset → /v1/assets/locations | ✓ `/v1/assets/locations` | ✓ | ✅ WIRED |
| assets | /assets/scan | — | — | — | — | — | — NO_LOADER |
| assets | /assets/settings | — | — | — | — | — | — NO_LOADER |
| assets | /assets/verification/[id] | — | — | — | — | — | — NO_LOADER |
| assets | /assets/verification | — | — | — | — | — | — NO_LOADER |
| audit | /audit/cag | getCagParas | /api/v1/audit/paras | audit → /v1/audit/paras | ✓ `/v1/audit/paras` | ✓ | ✅ WIRED |
| audit | /audit/compliance | getAuditCompliance | /api/v1/audit/compliance | audit → /v1/audit/compliance | ✓ `/v1/audit/compliance` | ✓ | ✅ WIRED |
| audit | /audit/dashboard | getAuditDashboard | /api/v1/audit/dashboard | audit → /v1/audit/dashboard | ✓ `/v1/audit/dashboard` | ✓ | ✅ WIRED |
| audit | /audit/exports | getAuditExports | /api/v1/audit/exports | audit → /v1/audit/exports | ✓ `/v1/audit/exports` | ✓ | ✅ WIRED |
| audit | /audit/investigation/[id] | getInvestigationDetail | /api/v1/audit/investigations/:param | audit → /v1/audit/investigations/:param | ✓ `/v1/audit/investigations/:id` | ✓ | ✅ WIRED |
| audit | /audit/investigation | getInvestigations | /api/v1/audit/investigations | audit → /v1/audit/investigations | ✓ `/v1/audit/investigations` | ✓ | ✅ WIRED |
| audit | /audit/observations/[id] | getAuditObservationById | /api/v1/audit/observations/:param | audit → /v1/audit/observations/:param | ✓ `/v1/audit/observations/:id` | ✓ | ✅ WIRED |
| audit | /audit/observations | getAuditObservations | /api/v1/audit/observations | audit → /v1/audit/observations | ✓ `/v1/audit/observations` | ✓ | ✅ WIRED |
| audit | /audit | getAuditItems | /api/audit/events | audit-events → /audit/events | ✓ `/audit/events` | ✓ | ✅ WIRED |
| audit | /audit/plan | getAuditPlan | /api/v1/audit/plan | audit → /v1/audit/plan | ✓ `/v1/audit/plan` | ✓ | ✅ WIRED |
| audit | /audit/risk-register | getRiskRegister | /api/v1/audit/risks | audit → /v1/audit/risks | ✓ `/v1/audit/risks` | ✓ | ✅ WIRED |
| audit | /audit/vigilance | getVigilanceCases | /api/v1/audit/vigilance | audit → /v1/audit/vigilance | ✓ `/v1/audit/vigilance` | ✓ | ✅ WIRED |
| billing | /billing/gstn | — | — | — | — | — | — NO_LOADER |
| billing | /billing/invoices/[id] | — | — | — | — | — | — NO_LOADER |
| billing | /billing/invoices | — | — | — | — | — | — NO_LOADER |
| billing | /billing | — | — | — | — | — | — NO_LOADER |
| billing | /billing/payments | — | — | — | — | — | — NO_LOADER |
| billing | /billing/plans/[id] | getBillingPlanById | /api/v1/billing/plans/:param | billing → /v1/billing/plans/:param | ✓ `/v1/billing/plans/:id` | ✓ | ✅ WIRED |
| billing | /billing/plans/new | — | — | — | — | — | — NO_LOADER |
| billing | /billing/plans | — | — | — | — | — | — NO_LOADER |
| billing | /billing/subscriptions | — | — | — | — | — | — NO_LOADER |
| catalogue | /catalogue/bundles | — | — | — | — | — | — NO_LOADER |
| catalogue | /catalogue/categories | — | — | — | — | — | — NO_LOADER |
| catalogue | /catalogue | — | — | — | — | — | — NO_LOADER |
| catalogue | /catalogue/products | — | — | — | — | — | — NO_LOADER |
| catalogue | /catalogue/rates | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/events | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/identity | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/profiles/[id] | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/profiles | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/segments | — | — | — | — | — | — NO_LOADER |
| cdp | /cdp/steward | — | — | — | — | — | — NO_LOADER |
| change | /change/[id] | — | — | — | — | — | — NO_LOADER |
| change | /change/calendar | — | — | — | — | — | — NO_LOADER |
| change | /change/comms | — | — | — | — | — | — NO_LOADER |
| change | /change | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/alerts | getCitizenAlerts | /api/v1/citizen/alerts | citizen → /v1/citizen/alerts | ✓ `/v1/citizen/alerts` | ✓ | ✅ WIRED |
| citizen | /citizen/appeals | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/catalogue | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/certificates | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/discovery | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/documents/digilocker/callback | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/documents | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/eligibility | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/feedback | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/grievances/new | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/grievances | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/intake | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/notices | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/payments | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/portal | getCitizenPortal | /api/v1/citizen/portal/metrics | citizen → /v1/citizen/portal/metrics | ✓ `/v1/citizen/portal/metrics` | ✓ | ✅ WIRED |
| citizen | /citizen/requests/[id] | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/requests | getCitizenRequests | /api/v1/citizen/requests | citizen → /v1/citizen/requests | ✓ `/v1/citizen/requests` | ✓ | ✅ WIRED |
| citizen | /citizen/rti/[id] | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/rti | getRTIApplications | /api/v1/citizen/rti | citizen → /v1/citizen/rti | ✓ `/v1/citizen/rti` | ✓ | ✅ WIRED |
| citizen | /citizen/services/[serviceKey]/apply | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/services/[serviceKey] | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/services/[serviceKey]/track/[trackingNo] | — | — | — | — | — | — NO_LOADER |
| citizen | /citizen/surveys | getCitizenSurveys | /api/v1/citizen/surveys | citizen → /v1/citizen/surveys | ✓ `/v1/citizen/surveys` | ✓ | ✅ WIRED |
| contracts | /contracts/[id] | getContractById | /api/v1/contract/contracts/:param | contract → /v1/contract/contracts/:param | ✓ `/v1/contract/contracts/:id` | ✓ | ✅ WIRED |
| contracts | /contracts/[id] | getContractMilestones | /api/v1/contract/contracts/:param/milestones | contract → /v1/contract/contracts/:param/milestones | ✓ `/v1/contract/contracts/:id/milestones` | ✓ | ✅ WIRED |
| contracts | /contracts/[id] | getContractBonds | /api/v1/contract/contracts/:param/bonds | contract → /v1/contract/contracts/:param/bonds | ✓ `/v1/contract/contracts/:id/bonds` | ✓ | ✅ WIRED |
| contracts | /contracts/[id] | getContractObligations | /api/v1/contract/obligations | contract → /v1/contract/obligations | ✓ `/v1/contract/obligations` | ✓ | ✅ WIRED |
| contracts | /contracts/list | getContracts | /api/v1/contract/contracts | contract → /v1/contract/contracts | ✓ `/v1/contract/contracts` | ✓ | ✅ WIRED |
| contracts | /contracts/list | getVendorOptions | /api/v1/procurement/vendors | procurement → /v1/procurement/vendors | ✓ `/v1/procurement/vendors` | ✓ | ✅ WIRED |
| contracts | /contracts/new | getVendorOptions | /api/v1/procurement/vendors | procurement → /v1/procurement/vendors | ✓ `/v1/procurement/vendors` | ✓ | ✅ WIRED |
| contracts | /contracts | getContractExpirySummary | /api/v1/contract/contracts | contract → /v1/contract/contracts | ✓ `/v1/contract/contracts` | ✓ | ✅ WIRED |
| court | /court/admin | — | — | — | — | — | — NO_LOADER |
| court | /court/cases/[caseId] | — | — | — | — | — | — NO_LOADER |
| court | /court/cases | — | — | — | — | — | — NO_LOADER |
| court | /court/cause-list | — | — | — | — | — | — NO_LOADER |
| court | /court/hearings | — | — | — | — | — | — NO_LOADER |
| court | /court/orders | — | — | — | — | — | — NO_LOADER |
| court | /court | — | — | — | — | — | — NO_LOADER |
| crm | /crm/accounts/[id] | getCrmAccount | /api/v1/crm/accounts/:param | crm → /v1/crm/accounts/:param | ✓ `/v1/crm/accounts/:id` | ✓ | ✅ WIRED |
| crm | /crm/accounts/[id] | getCrmAccountAncestors | /api/v1/crm/accounts/:param/ancestors | crm → /v1/crm/accounts/:param/ancestors | ✓ `/v1/crm/accounts/:id/ancestors` | ✓ | ✅ WIRED |
| crm | /crm/accounts/[id] | getCrmAccountChildren | /api/v1/crm/accounts/:param/children | crm → /v1/crm/accounts/:param/children | ✓ `/v1/crm/accounts/:id/children` | ✓ | ✅ WIRED |
| crm | /crm/accounts | getCrmAccounts | /api/v1/crm/accounts | crm → /v1/crm/accounts | ✓ `/v1/crm/accounts` | ✓ | ✅ WIRED |
| crm | /crm/activities | getCRMActivities | /api/v1/crm/activities | crm → /v1/crm/activities | ✓ `/v1/crm/activities` | ✓ | ✅ WIRED |
| crm | /crm/agent-workload | — | — | — | — | — | — NO_LOADER |
| crm | /crm/assignment-directory | — | — | — | — | — | — NO_LOADER |
| crm | /crm/assignment-rules | — | — | — | — | — | — NO_LOADER |
| crm | /crm/campaigns/[id] | getCrmCampaignRoi | /api/v1/crm/campaigns/:param/roi | crm → /v1/crm/campaigns/:param/roi | ✓ `/v1/crm/campaigns/:id/roi` | ✓ | ✅ WIRED |
| crm | /crm/campaigns | getCrmCampaignRoiSummary | /api/v1/crm/campaigns/roi-summary | crm → /v1/crm/campaigns/roi-summary | ✓ `/v1/crm/campaigns/roi-summary` | ✓ | ✅ WIRED |
| crm | /crm/contacts/[id]/edit | getContactById | /api/v1/crm/contacts/:param/detail | crm → /v1/crm/contacts/:param/detail | ✓ `/v1/crm/contacts/:id/detail` | ✓ | ✅ WIRED |
| crm | /crm/contacts/[id] | getContactById | /api/v1/crm/contacts/:param/detail | crm → /v1/crm/contacts/:param/detail | ✓ `/v1/crm/contacts/:id/detail` | ✓ | ✅ WIRED |
| crm | /crm/contacts/import | — | — | — | — | — | — NO_LOADER |
| crm | /crm/contacts/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/contacts | — | — | — | — | — | — NO_LOADER |
| crm | /crm/control-tower | getCrmControlTower | /api/v1/crm/dashboard/control-tower | crm → /v1/crm/dashboard/control-tower | ✓ `/v1/crm/dashboard/control-tower` | ✓ | ✅ WIRED |
| crm | /crm/custom-fields | — | — | — | — | — | — NO_LOADER |
| crm | /crm/dashboard | getCRMDashboard | /api/v1/crm/dashboard | crm → /v1/crm/dashboard | ✓ `/v1/crm/dashboard` | ✓ | ✅ WIRED |
| crm | /crm/data-quality | — | — | — | — | — | — NO_LOADER |
| crm | /crm/deals/[id] | getDealById | /api/v1/crm/deals/:param | crm → /v1/crm/deals/:param | ✓ `/v1/crm/deals/:id` | ✓ | ✅ WIRED |
| crm | /crm/deals/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/deals | getDeals | /api/v1/crm/deals | crm → /v1/crm/deals | ✓ `/v1/crm/deals` | ✓ | ✅ WIRED |
| crm | /crm/dedup-candidates | — | — | — | — | — | — NO_LOADER |
| crm | /crm/dedup-rules | — | — | — | — | — | — NO_LOADER |
| crm | /crm/document-types | — | — | — | — | — | — NO_LOADER |
| crm | /crm/documents | — | — | — | — | — | — NO_LOADER |
| crm | /crm/escalation-rules | — | — | — | — | — | — NO_LOADER |
| crm | /crm/forecast | getPipelines | /api/v1/crm/pipelines | crm → /v1/crm/pipelines | ✓ `/v1/crm/pipelines` | ✓ | ✅ WIRED |
| crm | /crm/grievance-categories | — | — | — | — | — | — NO_LOADER |
| crm | /crm/grievances/[id] | — | — | — | — | — | — NO_LOADER |
| crm | /crm/grievances/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/grievances | getCrmGrievances | /api/v1/crm/grievances | crm → /v1/crm/grievances | ✓ `/v1/crm/grievances` | ✓ | ✅ WIRED |
| crm | /crm/health/[accountId] | getAccountHealthBreakdown | /api/v1/recommendations/health/:param/breakdown | recommendations → /v1/recommendations/health/:param/breakdown | ✓ `/v1/recommendations/health/:accountId/breakdown` | ✓ | ✅ WIRED |
| crm | /crm/health/[accountId] | getCrmAccounts | /api/v1/crm/accounts | crm → /v1/crm/accounts | ✓ `/v1/crm/accounts` | ✓ | ✅ WIRED |
| crm | /crm/health | getAccountHealthWatchlist | /api/v1/recommendations/health/at-risk | recommendations → /v1/recommendations/health/at-risk | ✓ `/v1/recommendations/health/:accountId` | ✓ | ✅ WIRED |
| crm | /crm/health | getCrmAccounts | /api/v1/crm/accounts | crm → /v1/crm/accounts | ✓ `/v1/crm/accounts` | ✓ | ✅ WIRED |
| crm | /crm/lead-forms | getCrmLeadCaptureForms | /api/v1/crm/lead-capture-forms | crm → /v1/crm/lead-capture-forms | ✓ `/v1/crm/lead-capture-forms` | ✓ | ✅ WIRED |
| crm | /crm/lead-reason-codes | — | — | — | — | — | — NO_LOADER |
| crm | /crm/lead-scoring | — | — | — | — | — | — NO_LOADER |
| crm | /crm/linked-accounts | — | — | — | — | — | — NO_LOADER |
| crm | /crm/onboarding/[id] | — | — | — | — | — | — NO_LOADER |
| crm | /crm/onboarding | — | — | — | — | — | — NO_LOADER |
| crm | /crm/opportunities/[id]/edit | — | — | — | — | — | — NO_LOADER |
| crm | /crm/opportunities/[id] | — | — | — | — | — | — NO_LOADER |
| crm | /crm/opportunities/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/opportunities | — | — | — | — | — | — NO_LOADER |
| crm | /crm/opportunity-ageing | — | — | — | — | — | — NO_LOADER |
| crm | /crm/overdue-tasks | — | — | — | — | — | — NO_LOADER |
| crm | /crm | — | — | — | — | — | — NO_LOADER |
| crm | /crm/pipeline | getPipelines | /api/v1/crm/pipelines | crm → /v1/crm/pipelines | ✓ `/v1/crm/pipelines` | ✓ | ✅ WIRED |
| crm | /crm/pipeline | getPipelineDeals | /api/v1/crm/deals | crm → /v1/crm/deals | ✓ `/v1/crm/deals` | ✓ | ✅ WIRED |
| crm | /crm/pipelines | — | — | — | — | — | — NO_LOADER |
| crm | /crm/price-books | — | — | — | — | — | — NO_LOADER |
| crm | /crm/products | — | — | — | — | — | — NO_LOADER |
| crm | /crm/qualification-frameworks | — | — | — | — | — | — NO_LOADER |
| crm | /crm/quotations | — | — | — | — | — | — NO_LOADER |
| crm | /crm/rti/[id] | — | — | — | — | — | — NO_LOADER |
| crm | /crm/rti/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/rti | getCrmRti | /api/v1/crm/rti | crm → /v1/crm/rti | ✓ `/v1/crm/rti` | ✓ | ✅ WIRED |
| crm | /crm/service-requests/[id] | — | — | — | — | — | — NO_LOADER |
| crm | /crm/service-requests/new | — | — | — | — | — | — NO_LOADER |
| crm | /crm/service-requests | — | — | — | — | — | — NO_LOADER |
| crm | /crm/service-types | — | — | — | — | — | — NO_LOADER |
| crm | /crm/task-escalation | — | — | — | — | — | — NO_LOADER |
| crm | /crm/voice-of-customer/feedback | — | — | — | — | — | — NO_LOADER |
| crm | /crm/voice-of-customer | getCrmCitizenRatings | /api/v1/crm/citizen-feedback/summary | crm → /v1/crm/citizen-feedback/summary | ✓ `/v1/crm/citizen-feedback/summary` | ✓ | ✅ WIRED |
| dashboard | /dashboard | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b1 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b2 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b3 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b4 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b5 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b6 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b7 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/b8 | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/engines | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id] | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/review | — | — | — | — | — | — NO_LOADER |
| designer | /designer/[id]/test | — | — | — | — | — | — NO_LOADER |
| designer | /designer/library | — | — | — | — | — | — NO_LOADER |
| designer | /designer/new | — | — | — | — | — | — NO_LOADER |
| designer | /designer | — | — | — | — | — | — NO_LOADER |
| developer-portal | /developer-portal | getAPIKeys | /api/v1/admin/api-keys | admin → /v1/admin/api-keys | ✓ `/v1/admin/api-keys` | ✓ | ✅ WIRED |
| documents | /documents/inbox/[id] | — | — | — | — | — | — NO_LOADER |
| documents | /documents/inbox | — | — | — | — | — | — NO_LOADER |
| documents | /documents/library | — | — | — | — | — | — NO_LOADER |
| documents | /documents/new | — | — | — | — | — | — NO_LOADER |
| documents | /documents | — | — | — | — | — | — NO_LOADER |
| domains | /domains/new | — | — | — | — | — | — NO_LOADER |
| domains | /domains | getCustomDomains | /api/v1/admin/custom-domains | admin → /v1/admin/custom-domains | ✓ `/v1/admin/custom-domains` | ✓ | ✅ WIRED |
| estab | /estab/approval-matrix | — | — | — | — | — | — NO_LOADER |
| estab | /estab/approvals | — | — | — | — | — | — NO_LOADER |
| estab | /estab/compliance | getEstabCompliance | /api/v1/estab/compliance | estab → /v1/estab/compliance | ✓ `/v1/estab/compliance` | ✓ | ✅ WIRED |
| estab | /estab/dak | — | — | — | — | — | — NO_LOADER |
| estab | /estab/dashboard | getEstabDashboard | /api/v1/estab/dashboard | estab → /v1/estab/dashboard | ✓ `/v1/estab/dashboard` | ✓ | ✅ WIRED |
| estab | /estab/dashboard | getEstabFiles | /api/v1/estab/files | estab → /v1/estab/files | ✓ `/v1/estab/files` | ✓ | ✅ WIRED |
| estab | /estab/dfa | — | — | — | — | — | — NO_LOADER |
| estab | /estab/dispatch | — | — | — | — | — | — NO_LOADER |
| estab | /estab/files/[id] | getEstabFileById | /api/v1/estab/files/:param | estab → /v1/estab/files/:param | ✓ `/v1/estab/files/:id` | ✓ | ✅ WIRED |
| estab | /estab/files/new | — | — | — | — | — | — NO_LOADER |
| estab | /estab/files | — | — | — | — | — | — NO_LOADER |
| estab | /estab/guesthouse/new | — | — | — | — | — | — NO_LOADER |
| estab | /estab/guesthouse | getGuesthouseBookings | /api/v1/estab/guesthouse-bookings | estab → /v1/estab/guesthouse-bookings | ✓ `/v1/estab/guesthouse-bookings` | ✓ | ✅ WIRED |
| estab | /estab/handover | — | — | — | — | — | — NO_LOADER |
| estab | /estab/inbox | getEstabDeskFiles | /api/v1/estab/files/mine | estab → /v1/estab/files/mine | ✓ `/v1/estab/files/mine` | ✓ | ✅ WIRED |
| estab | /estab/library/[id] | getLibraryBookById | /api/v1/estab/library/books/:param | estab → /v1/estab/library/books/:param | ✓ `/v1/estab/library/books/:id` | ✓ | ✅ WIRED |
| estab | /estab/library/issues | getLibraryBooks | /api/v1/estab/library/books | estab → /v1/estab/library/books | ✓ `/v1/estab/library/books` | ✓ | ✅ WIRED |
| estab | /estab/library/issues | getLibraryIssues | /api/v1/estab/library/issues | estab → /v1/estab/library/issues | ✓ `/v1/estab/library/issues` | ✓ | ✅ WIRED |
| estab | /estab/library | getLibraryBooks | /api/v1/estab/library/books | estab → /v1/estab/library/books | ✓ `/v1/estab/library/books` | ✓ | ✅ WIRED |
| estab | /estab/list | getEstabDashboard | /api/v1/estab/dashboard | estab → /v1/estab/dashboard | ✓ `/v1/estab/dashboard` | ✓ | ✅ WIRED |
| estab | /estab/list | getEstabFiles | /api/v1/estab/files | estab → /v1/estab/files | ✓ `/v1/estab/files` | ✓ | ✅ WIRED |
| estab | /estab/meetings/[id] | getMeetingById | /api/v1/estab/meetings/:param | estab → /v1/estab/meetings/:param | ✓ `/v1/estab/meetings/:id` | ✓ | ✅ WIRED |
| estab | /estab/meetings | getMeetings | /api/v1/estab/meetings | estab → /v1/estab/meetings | ✓ `/v1/estab/meetings` | ✓ | ✅ WIRED |
| estab | /estab/migration | — | — | — | — | — | — NO_LOADER |
| estab | /estab/notifications | — | — | — | — | — | — NO_LOADER |
| estab | /estab/operators | — | — | — | — | — | — NO_LOADER |
| estab | /estab | — | — | — | — | — | — NO_LOADER |
| estab | /estab/post-register | — | — | — | — | — | — NO_LOADER |
| estab | /estab/post-register/posts/[id] | — | — | — | — | — | — NO_LOADER |
| estab | /estab/post-register/proposals/[id] | — | — | — | — | — | — NO_LOADER |
| estab | /estab/post-register/proposals/new | — | — | — | — | — | — NO_LOADER |
| estab | /estab/post-register/rosters/[id] | — | — | — | — | — | — NO_LOADER |
| estab | /estab/quarters/[id] | — | — | — | — | — | — NO_LOADER |
| estab | /estab/quarters/allotments/[id] | — | — | — | — | — | — NO_LOADER |
| estab | /estab/quarters/allotments | — | — | — | — | — | — NO_LOADER |
| estab | /estab/quarters | — | — | — | — | — | — NO_LOADER |
| estab | /estab/vehicles/new | — | — | — | — | — | — NO_LOADER |
| estab | /estab/vehicles | getVehicles | /api/v1/estab/vehicles | estab → /v1/estab/vehicles | ✓ `/v1/estab/vehicles` | ✓ | ✅ WIRED |
| estab | /estab/workspace | — | — | — | — | — | — NO_LOADER |
| field | /field/agents | — | — | — | — | — | — NO_LOADER |
| field | /field | — | — | — | — | — | — NO_LOADER |
| field | /field/routes | — | — | — | — | — | — NO_LOADER |
| field | /field/sync | — | — | — | — | — | — NO_LOADER |
| field | /field/tasks | — | — | — | — | — | — NO_LOADER |
| field | /field/visits | — | — | — | — | — | — NO_LOADER |
| finance | /finance/accounting/financial-statements | getFinancialStatements | /api/v1/finance/statements | finance → /v1/finance/statements | ✓ `/v1/finance/statements` | ✓ | ✅ WIRED |
| finance | /finance/accounting/general-ledger | getFinanceGLPage | /api/v1/finance/journals/lines | finance → /v1/finance/journals/lines | ✓ `/v1/finance/journals/lines` | ✓ | ✅ WIRED |
| finance | /finance/accounting/journal-approvals | — | — | — | — | — | — NO_LOADER |
| finance | /finance/accounting/statement-set | — | — | — | — | — | — NO_LOADER |
| finance | /finance/accounting/vouchers/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/audit-paras/[id] | getFinanceAuditParaById | /api/v1/finance/audit-paras/:param | finance → /v1/finance/audit-paras/:param | ✓ `/v1/finance/audit-paras/:id` | ✓ | ✅ WIRED |
| finance | /finance/audit-paras/[id] | getFinanceAuditParaEvents | /api/v1/finance/audit-paras/:param/events | finance → /v1/finance/audit-paras/:param/events | ✓ `/v1/finance/audit-paras/:id/events` | ✓ | ✅ WIRED |
| finance | /finance/audit-paras | getFinanceAuditParas | /api/v1/finance/audit-paras | finance → /v1/finance/audit-paras | ✓ `/v1/finance/audit-paras` | ✓ | ✅ WIRED |
| finance | /finance/budget/allocation/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/allocation | getFinanceAllocations | /api/v1/finance/budget-allocations | finance → /v1/finance/budget-allocations | ✓ `/v1/finance/budget-allocations` | ✓ | ✅ WIRED |
| finance | /finance/budget/allocation | getFinanceBudgetsForReappropriation | /api/v1/finance/budgets | finance → /v1/finance/budgets | ✓ `/v1/finance/budgets` | ✓ | ✅ WIRED |
| finance | /finance/budget/commitments | getFinanceCommitments | /api/v1/finance/commitments | finance → /v1/finance/commitments | ✓ `/v1/finance/commitments` | ✓ | ✅ WIRED |
| finance | /finance/budget/demand-grants/[id] | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/demand-grants | getFinanceDemandGrants | /api/v1/finance/budgets/demand-grants | finance → /v1/finance/budgets/demand-grants | ✓ `/v1/finance/budgets/demand-grants` | ✓ | ✅ WIRED |
| finance | /finance/budget/formulation/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/formulation | getFinanceBudgets | /api/v1/finance/budgets | finance → /v1/finance/budgets | ✓ `/v1/finance/budgets` | ✓ | ✅ WIRED |
| finance | /finance/budget/fund-releases | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/lapse-statement | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/monitoring | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/outcome-budget | getFinanceOutcomeBudget | /api/v1/finance/budget-outcomes | finance → /v1/finance/budget-outcomes | ✓ `/v1/finance/budget-outcomes` | ✓ | ✅ WIRED |
| finance | /finance/budget/revised-estimates | getFinanceBudgets | /api/v1/finance/budgets | finance → /v1/finance/budgets | ✓ `/v1/finance/budgets` | ✓ | ✅ WIRED |
| finance | /finance/budget/sanctions/[id] | getFinanceSanctionById | /api/v1/finance/sanctions/:param | finance → /v1/finance/sanctions/:param | ✓ `/v1/finance/sanctions/:id` | ✓ | ✅ WIRED |
| finance | /finance/budget/sanctions/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/budget/sanctions | getFinanceSanctions | /api/v1/finance/sanctions | finance → /v1/finance/sanctions | ✓ `/v1/finance/sanctions` | ✓ | ✅ WIRED |
| finance | /finance/budget/sanctions | getFinanceSanctionsSummary | /api/v1/finance/sanctions/summary | finance → /v1/finance/sanctions/summary | ✓ `/v1/finance/sanctions/summary` | ✓ | ✅ WIRED |
| finance | /finance/chart-of-accounts/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/chart-of-accounts | — | — | — | — | — | — NO_LOADER |
| finance | /finance/config | getFinanceBankAccounts | /api/v1/finance/bank-accounts | finance → /v1/finance/bank-accounts | ✓ `/v1/finance/bank-accounts` | ✓ | ✅ WIRED |
| finance | /finance/config | getFinanceFiscalYears | /api/v1/finance/fiscal-years | finance → /v1/finance/fiscal-years | ✓ `/v1/finance/fiscal-years` | ✓ | ✅ WIRED |
| finance | /finance/config | getFinanceSettings | /api/v1/finance/settings | finance → /v1/finance/settings | ✓ `/v1/finance/settings` | ✓ | ✅ WIRED |
| finance | /finance/dashboard | getFinanceDashboard | /api/v1/finance/dashboard | finance → /v1/finance/dashboard | ✓ `/v1/finance/dashboard` | ✓ | ✅ WIRED |
| finance | /finance/dashboard | getFinanceSanctionsSummary | /api/v1/finance/sanctions/summary | finance → /v1/finance/sanctions/summary | ✓ `/v1/finance/sanctions/summary` | ✓ | ✅ WIRED |
| finance | /finance/debt/[id] | getFinanceDebtById | /api/v1/finance/debt/:param | finance → /v1/finance/debt/:param | ✓ `/v1/finance/debt/:id` | ✓ | ✅ WIRED |
| finance | /finance/debt/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/debt | getFinanceDebt | /api/v1/finance/debt | finance → /v1/finance/debt | ✓ `/v1/finance/debt` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/advances/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/expenditure/advances | getFinanceAdvances | /api/v1/finance/advances | finance → /v1/finance/advances | ✓ `/v1/finance/advances` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/bills/[id] | getFinanceBillById | /api/v1/finance/bills/:param | finance → /v1/finance/bills/:param | ✓ `/v1/finance/bills/:id` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/bills/new | getFinanceVendors | /api/v1/finance/vendors | finance → /v1/finance/vendors | ✓ `/v1/finance/vendors` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/bills/new | getFinanceDdos | /api/v1/finance/ddo | finance → /v1/finance/ddo | ✓ `/v1/finance/ddo` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/bills/new | getFinanceBillHeads | /api/v1/finance/accounts | finance → /v1/finance/accounts | ✓ `/v1/finance/accounts` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/bills | getFinanceBills | /api/v1/finance/bills | finance → /v1/finance/bills | ✓ `/v1/finance/bills` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/guarantees | getFinanceGuarantees | /api/v1/finance/guarantees | finance → /v1/finance/guarantees | ✓ `/v1/finance/guarantees` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/scheme-tracking/[id] | getFinanceSchemeById | /api/v1/finance/schemes/:param | finance → /v1/finance/schemes/:param | ✓ `/v1/finance/schemes/:id` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/scheme-tracking | getFinanceSchemes | /api/v1/finance/schemes | finance → /v1/finance/schemes | ✓ `/v1/finance/schemes` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/utilization-certificates/new | getFinanceSchemes | /api/v1/finance/schemes | finance → /v1/finance/schemes | ✓ `/v1/finance/schemes` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/utilization-certificates | getFinanceUCs | /api/v1/finance/utilization-certificates | finance → /v1/finance/utilization-certificates | ✓ `/v1/finance/utilization-certificates` | ✓ | ✅ WIRED |
| finance | /finance/expenditure/utilization-certificates | getFinanceSchemes | /api/v1/finance/schemes | finance → /v1/finance/schemes | ✓ `/v1/finance/schemes` | ✓ | ✅ WIRED |
| finance | /finance/fiscal-years | getFinanceFiscalYears | /api/v1/finance/fiscal-years | finance → /v1/finance/fiscal-years | ✓ `/v1/finance/fiscal-years` | ✓ | ✅ WIRED |
| finance | /finance/fiscal-years | getFinanceSettings | /api/v1/finance/settings | finance → /v1/finance/settings | ✓ `/v1/finance/settings` | ✓ | ✅ WIRED |
| finance | /finance/gst | — | — | — | — | — | — NO_LOADER |
| finance | /finance/journal-entry | — | — | — | — | — | — NO_LOADER |
| finance | /finance/medical | — | — | — | — | — | — NO_LOADER |
| finance | /finance/opening-balances | getFinanceSettings | /api/v1/finance/settings | finance → /v1/finance/settings | ✓ `/v1/finance/settings` | ✓ | ✅ WIRED |
| finance | /finance | — | — | — | — | — | — NO_LOADER |
| finance | /finance/payments/[id] | getFinancePaymentById | /api/v1/finance/payments/:param | finance → /v1/finance/payments/:param | ✓ `/v1/finance/payments/:id` | ✓ | ✅ WIRED |
| finance | /finance/payments/[id] | getFinancePaymentContext | /api/v1/finance/payments/:param/context | finance → /v1/finance/payments/:param/context | ✓ `/v1/finance/payments/:id/context` | ✓ | ✅ WIRED |
| finance | /finance/payments/new | getFinanceBills | /api/v1/finance/bills | finance → /v1/finance/bills | ✓ `/v1/finance/bills` | ✓ | ✅ WIRED |
| finance | /finance/payments/new | getFinanceDdos | /api/v1/finance/ddo | finance → /v1/finance/ddo | ✓ `/v1/finance/ddo` | ✓ | ✅ WIRED |
| finance | /finance/payments | getPayments | /api/v1/finance/payments | finance → /v1/finance/payments | ✓ `/v1/finance/payments` | ✓ | ✅ WIRED |
| finance | /finance/payments | getPaymentsSummary | /api/v1/finance/payments/summary | finance → /v1/finance/payments/summary | ✓ `/v1/finance/payments/summary` | ✓ | ✅ WIRED |
| finance | /finance/period-close | — | — | — | — | — | — NO_LOADER |
| finance | /finance/pfms | — | — | — | — | — | — NO_LOADER |
| finance | /finance/reconciliation/[id] | — | — | — | — | — | — NO_LOADER |
| finance | /finance/reconciliation | — | — | — | — | — | — NO_LOADER |
| finance | /finance/recurring-entries | — | — | — | — | — | — NO_LOADER |
| finance | /finance/revenue/challans/[id] | getFinanceChallanById | /api/v1/finance/challans/:param | finance → /v1/finance/challans/:param | ✓ `/v1/finance/challans/:id` | ✓ | ✅ WIRED |
| finance | /finance/revenue/challans/new | getFinanceBillHeads | /api/v1/finance/accounts | finance → /v1/finance/accounts | ✓ `/v1/finance/accounts` | ✓ | ✅ WIRED |
| finance | /finance/revenue/challans | getFinanceChallans | /api/v1/finance/challans | finance → /v1/finance/challans | ✓ `/v1/finance/challans` | ✓ | ✅ WIRED |
| finance | /finance/statutory/tds-returns | getFinanceTDSReturns | /api/v1/finance/vendor-tds | finance → /v1/finance/vendor-tds | ✓ `/v1/finance/vendor-tds` | ✓ | ✅ WIRED |
| finance | /finance/travel | — | — | — | — | — | — NO_LOADER |
| finance | /finance/treasury/cash-bank | getFinanceCashBook | /api/v1/finance/cash-book | finance → /v1/finance/cash-book | ✓ `/v1/finance/cash-book` | ✓ | ✅ WIRED |
| finance | /finance/treasury/cheques/[id] | getFinanceChequeById | /api/v1/finance/instruments/:param | finance → /v1/finance/instruments/:param | ✓ `/v1/finance/instruments/:id` | ✓ | ✅ WIRED |
| finance | /finance/treasury/cheques/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/treasury/cheques | getFinanceCheques | /api/v1/finance/instruments | finance → /v1/finance/instruments | ✓ `/v1/finance/instruments` | ✓ | ✅ WIRED |
| finance | /finance/treasury/deposits/[id] | — | — | — | — | — | — NO_LOADER |
| finance | /finance/treasury/deposits | getFinanceDeposits | /api/v1/finance/deposits | finance → /v1/finance/deposits | ✓ `/v1/finance/deposits` | ✓ | ✅ WIRED |
| finance | /finance/treasury/deposits | getFinanceDepositsSummary | /api/v1/finance/deposits/summary | finance → /v1/finance/deposits/summary | ✓ `/v1/finance/deposits/summary` | ✓ | ✅ WIRED |
| finance | /finance/treasury/e-payments | getFinanceEPayments | /api/v1/finance/payments | finance → /v1/finance/payments | ✓ `/v1/finance/payments` | ✓ | ✅ WIRED |
| finance | /finance/treasury/pfms | — | — | — | — | — | — NO_LOADER |
| finance | /finance/vendors/[id] | getFinanceVendorById | /api/v1/finance/vendors/:param | finance → /v1/finance/vendors/:param | ✓ `/v1/finance/vendors/:id` | ✓ | ✅ WIRED |
| finance | /finance/vendors/new | — | — | — | — | — | — NO_LOADER |
| finance | /finance/vendors | getFinanceVendors | /api/v1/finance/vendors | finance → /v1/finance/vendors | ✓ `/v1/finance/vendors` | ✓ | ✅ WIRED |
| fleet | /fleet | — | — | — | — | — | — NO_LOADER |
| fleet | /fleet/vehicles | — | — | — | — | — | — NO_LOADER |
| grants | /grants/[id] | getGrantById | /api/v1/grants/grants/:param | grant → /v1/grants/grants/:param | ✓ `/v1/grants/grants/:id` | ✓ | ✅ WIRED |
| grants | /grants/applications/[id] | getGranteeById | /api/v1/grants/grantees/:param | grant → /v1/grants/grantees/:param | ✓ `/v1/grants/grantees/:id` | ✓ | ✅ WIRED |
| grants | /grants/applications/[id] | getGrantInstallments | /api/v1/grants/installments | grant → /v1/grants/installments | ✓ `/v1/grants/installments` | ✓ | ✅ WIRED |
| grants | /grants/applications | — | — | — | — | — | — NO_LOADER |
| grants | /grants/dashboard | getGrantsDashboard | /api/v1/grants/dashboard | grant → /v1/grants/dashboard | ✓ `/v1/grants/dashboard` | ✓ | ✅ WIRED |
| grants | /grants/dashboard | getGrants | /api/v1/grants/grants | grant → /v1/grants/grants | ✓ `/v1/grants/grants` | ✓ | ✅ WIRED |
| grants | /grants/disbursements/[id] | — | — | — | — | — | — NO_LOADER |
| grants | /grants/grantees/[id] | getGranteeById | /api/v1/grants/grantees/:param | grant → /v1/grants/grantees/:param | ✓ `/v1/grants/grantees/:id` | ✓ | ✅ WIRED |
| grants | /grants/grantees | getGrantees | /api/v1/grants/grantees | grant → /v1/grants/grantees | ✓ `/v1/grants/grantees` | ✓ | ✅ WIRED |
| grants | /grants/installments | getGrantInstallments | /api/v1/grants/installments | grant → /v1/grants/installments | ✓ `/v1/grants/installments` | ✓ | ✅ WIRED |
| grants | /grants/list | getGrants | /api/v1/grants/grants | grant → /v1/grants/grants | ✓ `/v1/grants/grants` | ✓ | ✅ WIRED |
| grants | /grants | — | — | — | — | — | — NO_LOADER |
| grants | /grants/releases | getGrantReleases | /api/v1/grants/releases | grant → /v1/grants/releases | ✓ `/v1/grants/releases` | ✓ | ✅ WIRED |
| grants | /grants/schemes/[id]/apply | getGrantees | /api/v1/grants/grantees | grant → /v1/grants/grantees | ✓ `/v1/grants/grantees` | ✓ | ✅ WIRED |
| grants | /grants/schemes/[id] | — | — | — | — | — | — NO_LOADER |
| grants | /grants/schemes/new | — | — | — | — | — | — NO_LOADER |
| grants | /grants/schemes | — | — | — | — | — | — NO_LOADER |
| grants | /grants/utilization | getGrantUtilization | /api/v1/grants/utilization-certs | grant → /v1/grants/utilization-certs | ✓ `/v1/grants/utilization-certs` | ✓ | ✅ WIRED |
| help | /help/[module] | — | — | — | — | — | — NO_LOADER |
| help | /help | — | — | — | — | — | — NO_LOADER |
| helpdesk | /helpdesk/catalogue/[id] | getCatalogueOffering | /api/v1/helpdesk/catalogue/offerings/:param | helpdesk → /v1/helpdesk/catalogue/offerings/:param | ✓ `/v1/helpdesk/catalogue/offerings/:id` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/breaches | getCatalogueOfferings | /api/v1/helpdesk/catalogue/offerings | helpdesk → /v1/helpdesk/catalogue/offerings | ✓ `/v1/helpdesk/catalogue/offerings` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/breaches | getRequestBreachReport | /api/v1/helpdesk/catalogue/requests/breaches | helpdesk → /v1/helpdesk/catalogue/requests/breaches | ✓ `/v1/helpdesk/catalogue/requests/breaches` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/my-requests | getCatalogueOfferings | /api/v1/helpdesk/catalogue/offerings | helpdesk → /v1/helpdesk/catalogue/offerings | ✓ `/v1/helpdesk/catalogue/offerings` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/my-requests | getMyServiceRequests | /api/v1/helpdesk/catalogue/requests | helpdesk → /v1/helpdesk/catalogue/requests | ✓ `/v1/helpdesk/catalogue/requests` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue | getCatalogueOfferings | /api/v1/helpdesk/catalogue/offerings | helpdesk → /v1/helpdesk/catalogue/offerings | ✓ `/v1/helpdesk/catalogue/offerings` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue | getMyServiceRequests | /api/v1/helpdesk/catalogue/requests | helpdesk → /v1/helpdesk/catalogue/requests | ✓ `/v1/helpdesk/catalogue/requests` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/requests/[id] | getServiceRequest | /api/v1/helpdesk/catalogue/requests/:param | helpdesk → /v1/helpdesk/catalogue/requests/:param | ✓ `/v1/helpdesk/catalogue/requests/:id` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/catalogue/requests/[id] | getCatalogueOffering | /api/v1/helpdesk/catalogue/offerings/:param | helpdesk → /v1/helpdesk/catalogue/offerings/:param | ✓ `/v1/helpdesk/catalogue/offerings/:id` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/internal/[id] | getInternalHelpdeskTicketById | /api/v1/helpdesk/tickets/:param | helpdesk → /v1/helpdesk/tickets/:param | ✓ `/v1/helpdesk/tickets/:id` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/internal/new | — | — | — | — | — | — NO_LOADER |
| helpdesk | /helpdesk/internal | getInternalHelpdeskTickets | /api/v1/helpdesk/tickets | helpdesk → /v1/helpdesk/tickets | ✓ `/v1/helpdesk/tickets` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk | getHelpdeskTicketList | /api/v1/citizen/tickets | citizen → /v1/citizen/tickets | ✓ `/v1/citizen/tickets` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk | getTicketAnalytics | /api/v1/citizen/tickets/analytics | citizen → /v1/citizen/tickets/analytics | ✓ `/v1/citizen/tickets/analytics` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/reports | getTicketAnalytics | /api/v1/citizen/tickets/analytics | citizen → /v1/citizen/tickets/analytics | ✓ `/v1/citizen/tickets/analytics` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/slas | — | — | — | — | — | — NO_LOADER |
| helpdesk | /helpdesk/tickets/[id] | getHelpdeskTicketById | /api/v1/citizen/tickets/:param | citizen → /v1/citizen/tickets/:param | ✓ `/v1/citizen/tickets/:id` | ✓ | ✅ WIRED |
| helpdesk | /helpdesk/tickets/new | — | — | — | — | — | — NO_LOADER |
| helpdesk | /helpdesk/tickets | getHelpdeskTicketList | /api/v1/citizen/tickets | citizen → /v1/citizen/tickets | ✓ `/v1/citizen/tickets` | ✓ | ✅ WIRED |
| hr | /hr/advances | — | — | — | — | — | — NO_LOADER |
| hr | /hr/apar/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/apar/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/apar | — | — | — | — | — | — NO_LOADER |
| hr | /hr/appraisals/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/appraisals | — | — | — | — | — | — NO_LOADER |
| hr | /hr/attendance/config | — | — | — | — | — | — NO_LOADER |
| hr | /hr/attendance | getAttendanceList | /api/v1/hrms/attendance | hrms → /v1/hrms/attendance | ✓ `/v1/hrms/attendance` | ✓ | ✅ WIRED |
| hr | /hr/attendance | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/attendance/regularisation | getAttendanceRegularisations | /api/v1/hrms/attendance/regularisations | hrms → /v1/hrms/attendance/regularisations | ✓ `/v1/hrms/attendance/regularisations` | ✓ | ✅ WIRED |
| hr | /hr/audit-log | getHrAuditLog | /api/audit/events | audit-events → /audit/events | ✓ `/audit/events` | ✓ | ✅ WIRED |
| hr | /hr/audit-log | getHrAuditLogTotal | /api/audit/events/count | audit-events → /audit/events/count | ✓ `/audit/events/count` | ✓ | ✅ WIRED |
| hr | /hr/benefits | — | — | — | — | — | — NO_LOADER |
| hr | /hr/certifications | — | — | — | — | — | — NO_LOADER |
| hr | /hr/checkin-log | — | — | — | — | — | — NO_LOADER |
| hr | /hr/competency | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/confirmation | — | — | — | — | — | — NO_LOADER |
| hr | /hr/contractual/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/contractual | — | — | — | — | — | — NO_LOADER |
| hr | /hr/dashboard | getHRDashboard | /api/v1/hrms/dashboard | hrms → /v1/hrms/dashboard | ✓ `/v1/hrms/dashboard` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getDashboardLeaveInbox | /api/v1/hrms/dashboard/pending-leaves | hrms → /v1/hrms/dashboard/pending-leaves | ✓ `/v1/hrms/dashboard/pending-leaves` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getMyLeaveBalance | /api/v1/hrms/me/leave-balance | hrms → /v1/hrms/me/leave-balance | ✓ `/v1/hrms/me/leave-balance` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getMyAttendance | /api/v1/hrms/me/attendance | hrms → /v1/hrms/me/attendance | ✓ `/v1/hrms/me/attendance` | ✓ | ✅ WIRED |
| hr | /hr/dashboard | getMyLeaveApplications | /api/v1/hrms/me/leave-applications | hrms → /v1/hrms/me/leave-applications | ✓ `/v1/hrms/me/leave-applications` | ✓ | ✅ WIRED |
| hr | /hr/departments/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/departments | — | — | — | — | — | — NO_LOADER |
| hr | /hr/deputation/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/deputation | — | — | — | — | — | — NO_LOADER |
| hr | /hr/designations/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/designations | — | — | — | — | — | — NO_LOADER |
| hr | /hr/directory | — | — | — | — | — | — NO_LOADER |
| hr | /hr/disciplinary/[id] | getDisciplinaryCaseById | /api/v1/hrms/disciplinary-cases/:param | hrms → /v1/hrms/disciplinary-cases/:param | ✓ `/v1/hrms/disciplinary-cases/:caseId` | ✓ | ✅ WIRED |
| hr | /hr/disciplinary/[id] | getDisciplinaryCaseEvents | /api/v1/hrms/disciplinary-cases/:param/events | hrms → /v1/hrms/disciplinary-cases/:param/events | ✓ `/v1/hrms/disciplinary-cases/:caseId/events` | ✓ | ✅ WIRED |
| hr | /hr/disciplinary/[id] | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/disciplinary | — | — | — | — | — | — NO_LOADER |
| hr | /hr/dpc | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employee-types/[id]/edit | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employee-types/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employee-types | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employees/[id]/edit | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/employees/[id] | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/employees/import | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employees/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/employees | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/employees | getHRDashboard | /api/v1/hrms/dashboard | hrms → /v1/hrms/dashboard | ✓ `/v1/hrms/dashboard` | ✓ | ✅ WIRED |
| hr | /hr/expenses | — | — | — | — | — | — NO_LOADER |
| hr | /hr/goals | — | — | — | — | — | — NO_LOADER |
| hr | /hr/grade-bands | — | — | — | — | — | — NO_LOADER |
| hr | /hr/grievance/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/grievance/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/grievance | — | — | — | — | — | — NO_LOADER |
| hr | /hr/holidays | — | — | — | — | — | — NO_LOADER |
| hr | /hr/icc/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/icc | — | — | — | — | — | — NO_LOADER |
| hr | /hr/id-cards/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/id-cards | — | — | — | — | — | — NO_LOADER |
| hr | /hr/interns | — | — | — | — | — | — NO_LOADER |
| hr | /hr/jd-templates/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/jd-templates/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/jd-templates | — | — | — | — | — | — NO_LOADER |
| hr | /hr/leave/allocate | — | — | — | — | — | — NO_LOADER |
| hr | /hr/leave/apply | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/leave/apply | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/leave/approvals | — | — | — | — | — | — NO_LOADER |
| hr | /hr/leave/balance | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/leave/history | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/leave | getLeaveRequestPage | /api/v1/hrms/leave-requests | hrms → /v1/hrms/leave-requests | ✓ `/v1/hrms/leave-requests` | ✓ | ✅ WIRED |
| hr | /hr/leave-policies | — | — | — | — | — | — NO_LOADER |
| hr | /hr/leave-types | — | — | — | — | — | — NO_LOADER |
| hr | /hr/loans | — | — | — | — | — | — NO_LOADER |
| hr | /hr/locations/[id]/edit | — | — | — | — | — | — NO_LOADER |
| hr | /hr/locations/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/locations/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/locations | — | — | — | — | — | — NO_LOADER |
| hr | /hr/medical/new | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/medical/new | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/medical | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/office-locations | — | — | — | — | — | — NO_LOADER |
| hr | /hr/onboarding/[id] | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/onboarding | — | — | — | — | — | — NO_LOADER |
| hr | /hr/org-chart | getOrgChart | /api/v1/hrms/org-chart | hrms → /v1/hrms/org-chart | ✓ `/v1/hrms/org-chart` | ✓ | ✅ WIRED |
| hr | /hr/outsourced | — | — | — | — | — | — NO_LOADER |
| hr | /hr/overtime/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/overtime | — | — | — | — | — | — NO_LOADER |
| hr | /hr | — | — | — | — | — | — NO_LOADER |
| hr | /hr/pay-matrix | getPayMatrix | /api/v1/hrms/pay-matrix | hrms → /v1/hrms/pay-matrix | ✓ `/v1/hrms/pay-matrix` | ✓ | ✅ WIRED |
| hr | /hr/payroll/[id] | getPayrollRunById | /api/v1/payroll/runs/:param | payroll → /v1/payroll/runs/:param | ✓ `/v1/payroll/runs/:id` | ✓ | ✅ WIRED |
| hr | /hr/payroll/[id] | getPayrollRunDetails | /api/v1/payroll/runs | payroll → /v1/payroll/runs | ✓ `/v1/payroll/runs` | ✓ | ✅ WIRED |
| hr | /hr/payroll/arrears | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/bonus | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/comparison | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/corrections | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/costing | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/ctc | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/da-rates | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/ddos | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/disbursement | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/flex-benefits | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/fnf | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/form16 | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/gpf | getGpfStatements | /api/v1/payroll/statutory/gpf | payroll → /v1/payroll/statutory/gpf | ✓ `/v1/payroll/statutory/gpf` | ✓ | ✅ WIRED |
| hr | /hr/payroll/income-tax | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/loans | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/my-slips | getMySlips | /api/v1/payroll/slips/mine | payroll → /v1/payroll/slips/mine | ✓ `/v1/payroll/slips/mine` | ✓ | ✅ WIRED |
| hr | /hr/payroll/nps | getNpsStatements | /api/v1/payroll/statutory/nps | payroll → /v1/payroll/statutory/nps | ✓ `/v1/payroll/statutory/nps` | ✓ | ✅ WIRED |
| hr | /hr/payroll/off-cycle | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll | getPayrollRunDetails | /api/v1/payroll/runs | payroll → /v1/payroll/runs | ✓ `/v1/payroll/runs` | ✓ | ✅ WIRED |
| hr | /hr/payroll | getPayrollStructures | /api/v1/payroll/structures | payroll → /v1/payroll/structures | ✓ `/v1/payroll/structures` | ✓ | ✅ WIRED |
| hr | /hr/payroll/pay-groups/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/pay-groups | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/pay-groups/unassigned | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/pensioners/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/pensioners/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/pensioners | getPensioners | /api/v1/payroll/pensioners | payroll → /v1/payroll/pensioners | ✓ `/v1/payroll/pensioners` | ✓ | ✅ WIRED |
| hr | /hr/payroll/period | getPayrollRunDetails | /api/v1/payroll/runs | payroll → /v1/payroll/runs | ✓ `/v1/payroll/runs` | ✓ | ✅ WIRED |
| hr | /hr/payroll/project-costing | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/register | getPayrollRunDetails | /api/v1/payroll/runs | payroll → /v1/payroll/runs | ✓ `/v1/payroll/runs` | ✓ | ✅ WIRED |
| hr | /hr/payroll/reimbursements | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/payroll/reimbursements/receipt-policy | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/returns | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/runs | getPayrollRunDetails | /api/v1/payroll/runs | payroll → /v1/payroll/runs | ✓ `/v1/payroll/runs` | ✓ | ✅ WIRED |
| hr | /hr/payroll/salary-revisions | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/salary-slips/[id] | getSlipById | /api/v1/payroll/slips/:param | payroll → /v1/payroll/slips/:param | ✓ `/v1/payroll/slips/:id` | ✓ | ✅ WIRED |
| hr | /hr/payroll/salary-slips | getSalarySlips | /api/v1/payroll/salary-slips | payroll → /v1/payroll/salary-slips | ✓ `/v1/payroll/salary-slips` | ✓ | ✅ WIRED |
| hr | /hr/payroll/slips/[id] | getSlipById | /api/v1/payroll/slips/:param | payroll → /v1/payroll/slips/:param | ✓ `/v1/payroll/slips/:id` | ✓ | ✅ WIRED |
| hr | /hr/payroll/statutory/challans | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/esi | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/gpf | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/gratuity | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/lwf | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/nps | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/perquisite | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/pf | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/statutory/pt | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/structures/[id]/components | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/structures | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/tax-config | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/tax-declaration | — | — | — | — | — | — NO_LOADER |
| hr | /hr/payroll/tax-proofs | — | — | — | — | — | — NO_LOADER |
| hr | /hr/promotion | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/[id]/applications/[appId] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/[id]/results/admit-card/[attemptId] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/[id]/results | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/[id]/selection | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/requisitions | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/settings | — | — | — | — | — | — NO_LOADER |
| hr | /hr/recruitment/talent-pool | — | — | — | — | — | — NO_LOADER |
| hr | /hr/retirement | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/rti/[id] | — | — | — | — | — | — NO_LOADER |
| hr | /hr/rti | — | — | — | — | — | — NO_LOADER |
| hr | /hr/salary-structure | — | — | — | — | — | — NO_LOADER |
| hr | /hr/service-book | — | — | — | — | — | — NO_LOADER |
| hr | /hr/shift-requests | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/shift-requests | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/shifts | — | — | — | — | — | — NO_LOADER |
| hr | /hr/skills | — | — | — | — | — | — NO_LOADER |
| hr | /hr/social-feed | — | — | — | — | — | — NO_LOADER |
| hr | /hr/staffing-plan | — | — | — | — | — | — NO_LOADER |
| hr | /hr/succession | — | — | — | — | — | — NO_LOADER |
| hr | /hr/training/[id] | getTrainingPrograms | /api/v1/hrms/training-programs | hrms → /v1/hrms/training-programs | ✓ `/v1/hrms/training-programs` | ✓ | ✅ WIRED |
| hr | /hr/training/[id] | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/training/feedback | — | — | — | — | — | — NO_LOADER |
| hr | /hr/training/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/training/nominations | — | — | — | — | — | — NO_LOADER |
| hr | /hr/training | getTrainingPrograms | /api/v1/hrms/training-programs | hrms → /v1/hrms/training-programs | ✓ `/v1/hrms/training-programs` | ✓ | ✅ WIRED |
| hr | /hr/transfer | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| hr | /hr/travel | — | — | — | — | — | — NO_LOADER |
| hr | /hr/vigilance | — | — | — | — | — | — NO_LOADER |
| hr | /hr/wfh | getEmployees | /api/v1/hrms/employees | hrms → /v1/hrms/employees | ✓ `/v1/hrms/employees` | ✓ | ✅ WIRED |
| hr | /hr/wfh | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| hr | /hr/work-summary | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/analytics | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/contractual | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/interns | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/outsourced | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/overtime/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/overtime | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/staffing-plan | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/wfh/new | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/wfh | — | — | — | — | — | — NO_LOADER |
| hr | /hr/workforce/work-summary | — | — | — | — | — | — NO_LOADER |
| identity | /identity/api-keys | — | — | — | — | — | — NO_LOADER |
| identity | /identity/breakglass | — | — | — | — | — | — NO_LOADER |
| identity | /identity | — | — | — | — | — | — NO_LOADER |
| identity | /identity/sessions | — | — | — | — | — | — NO_LOADER |
| identity | /identity/users | — | — | — | — | — | — NO_LOADER |
| identity | /identity/webauthn | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/assignments | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/capa | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/inspections/[id] | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/inspections | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/reports/[id] | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/reports/new | — | — | — | — | — | — NO_LOADER |
| inspection | /inspection/reports | — | — | — | — | — | — NO_LOADER |
| install | /install/console | getInstallSteps | /api/v1/install/steps | install → /v1/install/steps | ✓ `/v1/install/steps` | ✓ | ✅ WIRED |
| install | /install/domain-packs | — | — | — | — | — | — NO_LOADER |
| install | /install/modules | — | — | — | — | — | — NO_LOADER |
| install | /install | getInstallSteps | /api/v1/install/steps | install → /v1/install/steps | ✓ `/v1/install/steps` | ✓ | ✅ WIRED |
| install | /install/silos | — | — | — | — | — | — NO_LOADER |
| install | /install/stages | — | — | — | — | — | — NO_LOADER |
| install | /install/steps | getInstallSteps | /api/v1/install/steps | install → /v1/install/steps | ✓ `/v1/install/steps` | ✓ | ✅ WIRED |
| inventory | /inventory/[id] | getStockItemById | /api/v1/stock/items/:param | stock → /v1/stock/items/:param | ✓ `/v1/stock/items/:id` | ✓ | ✅ WIRED |
| inventory | /inventory/bins/new | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/bins | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/cycle-counts/[id] | getCycleCountById | /api/v1/inventory/cycle-counts/:param | inventory → /v1/inventory/cycle-counts/:param | ✓ `/v1/inventory/cycle-counts/:id` | ✓ | ✅ WIRED |
| inventory | /inventory/goods-returns/[id] | getGoodsReturnById | /api/v1/inventory/goods-returns/:param | inventory → /v1/inventory/goods-returns/:param | ✓ `/v1/inventory/goods-returns/:id` | ✓ | ✅ WIRED |
| inventory | /inventory/goods-returns | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/issues | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/items/[id] | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/items/new | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/items | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/items/unlinked | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/ledger/new | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/list | getStockItems | /api/v1/stock/items | stock → /v1/stock/items | ✓ `/v1/stock/items` | ✓ | ✅ WIRED |
| inventory | /inventory/low-stock | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/movements/[id] | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/receipts | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/reconcile | getStockLedger | /api/v1/stock/ledger | stock → /v1/stock/ledger | ✓ `/v1/stock/ledger` | ✓ | ✅ WIRED |
| inventory | /inventory/reconcile | getStockItems | /api/v1/stock/items | stock → /v1/stock/items | ✓ `/v1/stock/items` | ✓ | ✅ WIRED |
| inventory | /inventory/reservations | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/settings | — | — | — | — | — | — NO_LOADER |
| inventory | /inventory/substitutes | — | — | — | — | — | — NO_LOADER |
| journeys | /journeys/active | — | — | — | — | — | — NO_LOADER |
| journeys | /journeys/analytics | — | — | — | — | — | — NO_LOADER |
| journeys | /journeys/builder | — | — | — | — | — | — NO_LOADER |
| journeys | /journeys | — | — | — | — | — | — NO_LOADER |
| journeys | /journeys/templates | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/assistant | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/dashboard | getKnowledgeDocs | /api/v1/knowledge/documents | knowledge → /v1/knowledge/documents | ✓ `/v1/knowledge/documents` | ✓ | ✅ WIRED |
| knowledge | /knowledge/dashboard | getKnowledgeDocsSummary | /api/v1/knowledge/documents/summary | knowledge → /v1/knowledge/documents/summary | ✓ `/v1/knowledge/documents/summary` | ✓ | ✅ WIRED |
| knowledge | /knowledge/documents/[id] | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/documents/new | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/faqs | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/list | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/policies/[id] | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/policies/new | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/policies | — | — | — | — | — | — NO_LOADER |
| knowledge | /knowledge/records | getKnowledgeRecords | /api/v1/knowledge/records | knowledge → /v1/knowledge/records | ✓ `/v1/knowledge/records` | ✓ | ✅ WIRED |
| knowledge | /knowledge/repository | getKnowledgeDocs | /api/v1/knowledge/documents | knowledge → /v1/knowledge/documents | ✓ `/v1/knowledge/documents` | ✓ | ✅ WIRED |
| knowledge | /knowledge/search | getKnowledgeDocs | /api/v1/knowledge/documents | knowledge → /v1/knowledge/documents | ✓ `/v1/knowledge/documents` | ✓ | ✅ WIRED |
| learning | /learning/assessments/[id] | — | — | — | — | — | — NO_LOADER |
| learning | /learning/assessments | — | — | — | — | — | — NO_LOADER |
| learning | /learning/assessments/verify | — | — | — | — | — | — NO_LOADER |
| learning | /learning/calendar | — | — | — | — | — | — NO_LOADER |
| learning | /learning/competency | — | — | — | — | — | — NO_LOADER |
| learning | /learning/courses/[id]/lessons/[lessonId] | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| learning | /learning/courses/[id] | getMyProfile | /api/v1/hrms/me/profile | hrms → /v1/hrms/me/profile | ✓ `/v1/hrms/me/profile` | ✓ | ✅ WIRED |
| learning | /learning/courses | — | — | — | — | — | — NO_LOADER |
| learning | /learning/my-learning | getEmployeeById | /api/v1/hrms/employees/:param | hrms → /v1/hrms/employees/:param | ✓ `/v1/hrms/employees/:id` | ✓ | ✅ WIRED |
| learning | /learning | — | — | — | — | — | — NO_LOADER |
| learning | /learning/training-plans/[id] | — | — | — | — | — | — NO_LOADER |
| learning | /learning/training-plans/new | — | — | — | — | — | — NO_LOADER |
| learning | /learning/training-plans | — | — | — | — | — | — NO_LOADER |
| legal | /legal/advocates | — | — | — | — | — | — NO_LOADER |
| legal | /legal/cases/[id] | getLegalCaseById | /api/v1/legal/cases/:param | legal → /v1/legal/cases/:param | ✓ `/v1/legal/cases/:id` | ✓ | ✅ WIRED |
| legal | /legal/cases/new | — | — | — | — | — | — NO_LOADER |
| legal | /legal/court-orders/new | getLegalCases | /api/v1/legal/cases | legal → /v1/legal/cases | ✓ `/v1/legal/cases` | ✓ | ✅ WIRED |
| legal | /legal/court-orders | getCourtOrdersPage | /api/v1/legal/court-orders | legal → /v1/legal/court-orders | ✓ `/v1/legal/court-orders` | ✓ | ✅ WIRED |
| legal | /legal/dashboard | getLegalDashboard | /api/v1/legal/dashboard | legal → /v1/legal/dashboard | ✓ `/v1/legal/dashboard` | ✓ | ✅ WIRED |
| legal | /legal/dashboard | getLegalHearings | /api/v1/legal/hearings | legal → /v1/legal/hearings | ✓ `/v1/legal/hearings` | ✓ | ✅ WIRED |
| legal | /legal/hearings | getLegalHearings | /api/v1/legal/hearings | legal → /v1/legal/hearings | ✓ `/v1/legal/hearings` | ✓ | ✅ WIRED |
| legal | /legal/list | getLegalCases | /api/v1/legal/cases | legal → /v1/legal/cases | ✓ `/v1/legal/cases` | ✓ | ✅ WIRED |
| legal | /legal/notices/new | — | — | — | — | — | — NO_LOADER |
| legal | /legal/notices | getLegalNotices | /api/v1/legal/notices | legal → /v1/legal/notices | ✓ `/v1/legal/notices` | ✓ | ✅ WIRED |
| legal | /legal/opinions/[id] | getLegalOpinionById | /api/v1/legal/opinions/:param | legal → /v1/legal/opinions/:param | ✓ `/v1/legal/opinions/:id` | ✓ | ✅ WIRED |
| legal | /legal/opinions/new | — | — | — | — | — | — NO_LOADER |
| legal | /legal/opinions | getLegalOpinions | /api/v1/legal/opinions | legal → /v1/legal/opinions | ✓ `/v1/legal/opinions` | ✓ | ✅ WIRED |
| legal | /legal | — | — | — | — | — | — NO_LOADER |
| library | /library | — | — | — | — | — | — NO_LOADER |
| locations | /locations/geofences | — | — | — | — | — | — NO_LOADER |
| locations | /locations/infrastructure | — | — | — | — | — | — NO_LOADER |
| locations | /locations/jurisdictions | — | — | — | — | — | — NO_LOADER |
| locations | /locations/list | — | — | — | — | — | — NO_LOADER |
| locations | /locations/maps/monitoring | — | — | — | — | — | — NO_LOADER |
| locations | /locations/maps | — | — | — | — | — | — NO_LOADER |
| locations | /locations | — | — | — | — | — | — NO_LOADER |
| locations | /locations/parcels/[id] | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty/accruals | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty/members | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty/programs | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty/redemptions | — | — | — | — | — | — NO_LOADER |
| loyalty | /loyalty/tiers | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting/admin | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting/meetings/[meetingId]/minutes | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting/meetings/[meetingId] | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting/meetings/new | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting/meetings | — | — | — | — | — | — NO_LOADER |
| meeting | /meeting | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata/entities | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata/fields | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata/forms | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata/records | — | — | — | — | — | — NO_LOADER |
| metadata | /metadata/rules | — | — | — | — | — | — NO_LOADER |
| municipal | /municipal/[serviceKey]/applications/[id] | — | — | — | — | — | — NO_LOADER |
| municipal | /municipal/[serviceKey]/applications | — | — | — | — | — | — NO_LOADER |
| municipal | /municipal/[serviceKey] | — | — | — | — | — | — NO_LOADER |
| municipal | /municipal | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/campaigns/[id] | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/campaigns | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/compose | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/deliveries/[id] | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/deliveries | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/experiments | getNotificationExperiments | /api/v1/notification/experiments | notification-v1 → /v1/notification/experiments | ✓ `/v1/notification/experiments` | ✓ | ✅ WIRED |
| notifications | /notifications/list | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications | getNotificationDeliveries | /api/notification/deliveries | notification → /notifications/deliveries | ✓ `/notifications/deliveries` | ✓ | ✅ WIRED |
| notifications | /notifications | getNotificationExperiments | /api/v1/notification/experiments | notification-v1 → /v1/notification/experiments | ✓ `/v1/notification/experiments` | ✓ | ✅ WIRED |
| notifications | /notifications/templates/[id] | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/templates/new | — | — | — | — | — | — NO_LOADER |
| notifications | /notifications/templates | — | — | — | — | — | — NO_LOADER |
| platform-admin | /platform-admin/audit-log | getTenantAuditLog | /api/v1/audit/events | audit → /v1/audit/events | ✓ `/v1/audit/events` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/billing | getPendingDowngradeRequests | /api/v1/tenant/subscription/downgrade-requests/pending | tenant-singular → /v1/tenant/subscription/downgrade-requests/pending | ✓ `/v1/tenant/subscription/downgrade-requests/pending` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/org-config | getOrgHierarchyLevels | /api/v1/admin/org-hierarchy-levels | admin → /v1/admin/org-hierarchy-levels | ✓ `/v1/admin/org-hierarchy-levels` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin | getOrgHierarchyLevels | /api/v1/admin/org-hierarchy-levels | admin → /v1/admin/org-hierarchy-levels | ✓ `/v1/admin/org-hierarchy-levels` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin | getTenantAuditLog | /api/v1/audit/events | audit → /v1/audit/events | ✓ `/v1/audit/events` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/roles | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/roles | getAdminPermissionsList | /api/v1/admin/permissions | admin → /v1/admin/permissions | ✓ `/v1/admin/permissions` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/system-settings | getAdminSettings | /api/v1/admin/settings | admin → /v1/admin/settings | ✓ `/v1/admin/settings` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/tenant-config | getTenantConfig | /api/v1/admin/tenant-config | admin → /v1/admin/tenant-config | ✓ `/v1/admin/tenant-config` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/users | getAdminUsers | /api/identity/users | identity → /identity/users | ✓ `/identity/users` | ✓ | ✅ WIRED |
| platform-admin | /platform-admin/users | getAdminRolesList | /api/v1/admin/roles | admin → /v1/admin/roles | ✓ `/v1/admin/roles` | ✓ | ✅ WIRED |
| plugins | /plugins/hooks | — | — | — | — | — | — NO_LOADER |
| plugins | /plugins/installed | getPlugins | /api/v1/plugins/items | plugin → /v1/plugins/items | ✓ `/v1/plugins/items` | ✓ | ✅ WIRED |
| plugins | /plugins/marketplace | — | — | — | — | — | — NO_LOADER |
| plugins | /plugins | — | — | — | — | — | — NO_LOADER |
| plugins | /plugins/registry | — | — | — | — | — | — NO_LOADER |
| policy | /policy/abac | getAdminRoles | /api/policy/roles | policy → /policy/roles | ✓ `/policy/roles` | ✓ | ✅ WIRED |
| policy | /policy/bindings | getAdminRoles | /api/policy/roles | policy → /policy/roles | ✓ `/policy/roles` | ✓ | ✅ WIRED |
| policy | /policy/bindings | getAdminUsers | /api/identity/users | identity → /identity/users | ✓ `/identity/users` | ✓ | ✅ WIRED |
| policy | /policy/evaluate | — | — | — | — | — | — NO_LOADER |
| policy | /policy | — | — | — | — | — | — NO_LOADER |
| policy | /policy/role-features | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/approval-settings | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/approvals/escalation | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/approvals | getProcurementApprovals | /api/v1/procurement/approvals | procurement → /v1/procurement/approvals | ✓ `/v1/procurement/approvals` | ✓ | ✅ WIRED |
| procurement | /procurement/bid-evaluation | getProcurementBidEvaluations | /api/v1/procurement/bid-evaluations | procurement → /v1/procurement/bid-evaluations | ✓ `/v1/procurement/bid-evaluations` | ✓ | ✅ WIRED |
| procurement | /procurement/contracts/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/contracts | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/dashboard | getProcurementDashboard | /api/v1/procurement/dashboard | procurement → /v1/procurement/dashboard | ✓ `/v1/procurement/dashboard` | ✓ | ✅ WIRED |
| procurement | /procurement/emd-bg | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/empanelment | getProcurementEmpanelment | /api/v1/procurement/empanelment | procurement → /v1/procurement/empanelment | ✓ `/v1/procurement/empanelment` | ✓ | ✅ WIRED |
| procurement | /procurement/gem | getProcurementGem | /api/v1/procurement/gem/items | procurement → /v1/procurement/gem/items | ✓ `/v1/procurement/gem/items` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/[id] | getProcurementGRNById | /api/v1/procurement/grns/:param | procurement → /v1/procurement/grns/:param | ✓ `/v1/procurement/grns/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/[id] | getSrnByGrn | /api/v1/inventory/srn/:param | inventory → /v1/inventory/srn/:param | ✓ `/v1/inventory/srn/:grnId` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/[id]/srn/new | getProcurementGRNById | /api/v1/procurement/grns/:param | procurement → /v1/procurement/grns/:param | ✓ `/v1/procurement/grns/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/[id]/srn | getSrnByGrn | /api/v1/inventory/srn/:param | inventory → /v1/inventory/srn/:param | ✓ `/v1/inventory/srn/:grnId` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/[id]/srn | getProcurementGRNById | /api/v1/procurement/grns/:param | procurement → /v1/procurement/grns/:param | ✓ `/v1/procurement/grns/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/grn/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/grn | getProcurementGRNSummary | /api/v1/procurement/grns/summary | procurement → /v1/procurement/grns/summary | ✓ `/v1/procurement/grns/summary` | ✓ | ✅ WIRED |
| procurement | /procurement/indents/[id] | getProcurementIndentById | /api/v1/procurement/indents/:param | procurement → /v1/procurement/indents/:param | ✓ `/v1/procurement/indents/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/indents/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/indents | getProcurementIndentSummary | /api/v1/procurement/indents/summary | procurement → /v1/procurement/indents/summary | ✓ `/v1/procurement/indents/summary` | ✓ | ✅ WIRED |
| procurement | /procurement/orders/[id]/amend | getProcurementPOById | /api/v1/procurement/pos/:param | procurement → /v1/procurement/pos/:param | ✓ `/v1/procurement/pos/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/orders/[id] | getProcurementPOById | /api/v1/procurement/pos/:param | procurement → /v1/procurement/pos/:param | ✓ `/v1/procurement/pos/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/orders/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/orders | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/planning/[id] | getProcurementAnnualPlanById | /api/v1/procurement/plans/ | procurement → /v1/procurement/plans/ | ✓ `/v1/procurement/plans` | ✓ | ✅ WIRED |
| procurement | /procurement/planning/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/planning | getProcurementAnnualPlans | /api/v1/procurement/plans | procurement → /v1/procurement/plans | ✓ `/v1/procurement/plans` | ✓ | ✅ WIRED |
| procurement | /procurement/pre-bid | getProcurementPreBid | /api/v1/procurement/pre-bid-conferences | procurement → /v1/procurement/pre-bid-conferences | ✓ `/v1/procurement/pre-bid-conferences` | ✓ | ✅ WIRED |
| procurement | /procurement/reverse-auction/[id] | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/reverse-auction | getProcurementReverseAuctions | /api/v1/procurement/reverse-auctions | procurement → /v1/procurement/reverse-auctions | ✓ `/v1/procurement/reverse-auctions` | ✓ | ✅ WIRED |
| procurement | /procurement/rfq/[id] | getRFQById | /api/v1/procurement/rfqs/:param | procurement → /v1/procurement/rfqs/:param | ✓ `/v1/procurement/rfqs/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/rfq/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/rfq | getRFQs | /api/v1/procurement/rfqs | procurement → /v1/procurement/rfqs | ✓ `/v1/procurement/rfqs` | ✓ | ✅ WIRED |
| procurement | /procurement/tenders/[id]/documents | getProcurementTenderById | /api/v1/procurement/tenders/:param | procurement → /v1/procurement/tenders/:param | ✓ `/v1/procurement/tenders/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/tenders/[id] | getProcurementTenderById | /api/v1/procurement/tenders/:param | procurement → /v1/procurement/tenders/:param | ✓ `/v1/procurement/tenders/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/tenders/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/tenders | getProcurementTenders | /api/v1/procurement/tenders | procurement → /v1/procurement/tenders | ✓ `/v1/procurement/tenders` | ✓ | ✅ WIRED |
| procurement | /procurement/vendors/[id] | getProcurementVendorById | /api/v1/procurement/vendors/:param | procurement → /v1/procurement/vendors/:param | ✓ `/v1/procurement/vendors/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/vendors/[id]/scorecard | getProcurementVendorScorecard | /api/v1/procurement/vendors/ | procurement → /v1/procurement/vendors/ | ✓ `/v1/procurement/vendors` | ✓ | ✅ WIRED |
| procurement | /procurement/vendors/[id]/scorecard | getProcurementVendorById | /api/v1/procurement/vendors/:param | procurement → /v1/procurement/vendors/:param | ✓ `/v1/procurement/vendors/:id` | ✓ | ✅ WIRED |
| procurement | /procurement/vendors/blacklist | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/vendors/new | — | — | — | — | — | — NO_LOADER |
| procurement | /procurement/vendors | getProcurementVendorSummary | /api/v1/procurement/vendors/summary | procurement → /v1/procurement/vendors/summary | ✓ `/v1/procurement/vendors/summary` | ✓ | ✅ WIRED |
| projects | /projects/[id]/members | getProjectMembers | /api/v1/projects/:param/members | projects → /v1/projects/:param/members | ✓ `/v1/projects/:id/members` | ✓ | ✅ WIRED |
| projects | /projects/[id] | getProjectById | /api/v1/project/projects/:param | project → /v1/projects/projects/:param | ✓ `/v1/projects/projects/:id` | ✓ | ✅ WIRED |
| projects | /projects/[id]/risks | getProjectRisks | /api/v1/projects/:param/risks | projects → /v1/projects/:param/risks | ✓ `/v1/projects/:id/risks` | ✓ | ✅ WIRED |
| projects | /projects/[id]/staff-cost | — | — | — | — | — | — NO_LOADER |
| projects | /projects/[id]/tasks | getProjectTasks | /api/v1/projects/:param/tasks | projects → /v1/projects/:param/tasks | ✓ `/v1/projects/:id/tasks` | ✓ | ✅ WIRED |
| projects | /projects/beneficiaries | getProjectBeneficiaries | /api/v1/projects/beneficiaries | projects → /v1/projects/beneficiaries | ✓ `/v1/projects/beneficiaries` | ✓ | ✅ WIRED |
| projects | /projects/dashboard | getProjectsDashboard | /api/v1/project/dashboard | project → /v1/projects/dashboard | ✓ `/v1/projects/dashboard` | ✓ | ✅ WIRED |
| projects | /projects/dashboard | getProjects | /api/v1/project/projects | project → /v1/projects/projects | ✓ `/v1/projects/projects` | ✓ | ✅ WIRED |
| projects | /projects/dashboard | getSchemes | /api/v1/project/schemes | project → /v1/projects/schemes | ✓ `/v1/projects/:id` | ✓ | ✅ WIRED |
| projects | /projects/delay-analysis | getProjectDelayAnalysis | /api/v1/projects/delay-analysis | projects → /v1/projects/delay-analysis | ✓ `/v1/projects/delay-analysis` | ✓ | ✅ WIRED |
| projects | /projects/dpr-tracking | getProjectDprs | /api/v1/projects/dprs | projects → /v1/projects/dprs | ✓ `/v1/projects/dprs` | ✓ | ✅ WIRED |
| projects | /projects/escalations | getProjectEscalations | /api/v1/projects/escalations | projects → /v1/projects/escalations | ✓ `/v1/projects/escalations` | ✓ | ✅ WIRED |
| projects | /projects/fund-releases | getProjectFundReleases | /api/v1/project/fund-releases | project → /v1/projects/fund-releases | ✓ `/v1/projects/:id` | ✓ | ✅ WIRED |
| projects | /projects/list | getProjects | /api/v1/project/projects | project → /v1/projects/projects | ✓ `/v1/projects/projects` | ✓ | ✅ WIRED |
| projects | /projects/milestones | getMilestones | /api/v1/project/milestones | project → /v1/projects/milestones | ✓ `/v1/projects/milestones` | ✓ | ✅ WIRED |
| projects | /projects/new | getSchemes | /api/v1/project/schemes | project → /v1/projects/schemes | ✓ `/v1/projects/:id` | ✓ | ✅ WIRED |
| projects | /projects | — | — | — | — | — | — NO_LOADER |
| projects | /projects/schemes/[id] | getSchemeDetail | /api/v1/project/schemes/:param | project → /v1/projects/schemes/:param | ✓ `/v1/projects/schemes/:id` | ✓ | ✅ WIRED |
| projects | /projects/schemes | getSchemes | /api/v1/project/schemes | project → /v1/projects/schemes | ✓ `/v1/projects/:id` | ✓ | ✅ WIRED |
| projects | /projects/utilization | — | — | — | — | — | — NO_LOADER |
| projects | /projects/wbs | getProjectWbs | /api/v1/projects/wbs | projects → /v1/projects/wbs | ✓ `/v1/projects/wbs` | ✓ | ✅ WIRED |
| recommendations | /recommendations/feedback | — | — | — | — | — | — NO_LOADER |
| recommendations | /recommendations/health | — | — | — | — | — | — NO_LOADER |
| recommendations | /recommendations/matrix | — | — | — | — | — | — NO_LOADER |
| recommendations | /recommendations/nba | — | — | — | — | — | — NO_LOADER |
| recommendations | /recommendations | — | — | — | — | — | — NO_LOADER |
| reports | /reports/[id] | getReportJobById | /api/v1/reports/report-jobs/:param | reports → /v1/reports/report-jobs/:param | ✓ `/v1/reports/report-jobs/:id` | ✓ | ✅ WIRED |
| reports | /reports/dashboard | getReportsDashboard | /api/v1/reports/dashboards | reports → /v1/reports/dashboards | ✓ `/v1/reports/dashboards` | ✓ | ✅ WIRED |
| reports | /reports/kpi | getKPIs | /api/v1/reports/kpis | reports → /v1/reports/kpis | ✓ `/v1/reports/kpis` | ✓ | ✅ WIRED |
| reports | /reports/list/new | — | — | — | — | — | — NO_LOADER |
| reports | /reports/list | getReportJobs | /api/v1/reports/report-jobs | reports → /v1/reports/report-jobs | ✓ `/v1/reports/report-jobs` | ✓ | ✅ WIRED |
| reports | /reports/mis | getMISSummary | /api/v1/reports/mis | reports → /v1/reports/mis | ✓ `/v1/reports/mis` | ✓ | ✅ WIRED |
| reports | /reports | — | — | — | — | — | — NO_LOADER |
| reports | /reports/scheduled | getReportTemplates | /api/v1/reports/templates | reports → /v1/reports/templates | ✓ `/v1/reports/templates` | ✓ | ✅ WIRED |
| revenue | /revenue/adjustments | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/analytics | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/assessees/[id] | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/assessees | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/assessments | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/bbps | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/bills | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/config | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/instalments/[id] | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/instalments | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/receipts | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/recovery | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/refunds/[id]/decide | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/refunds | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/trade-licenses | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/waivers/[id]/decide | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/waivers | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/write-offs/[id]/decide | — | — | — | — | — | — NO_LOADER |
| revenue | /revenue/write-offs | — | — | — | — | — | — NO_LOADER |
| settings | /settings/branding | — | — | — | — | — | — NO_LOADER |
| setup | /setup | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/appeals/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/appeals | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/cycles/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/cycles | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/joining | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/orders/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/orders | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/preferences/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/preferences/draws | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/preferences/new | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/preferences | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/relieving | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/requests/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/requests/new | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/requests | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/runs/[id] | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/runs | — | — | — | — | — | — NO_LOADER |
| smarttransfer | /smarttransfer/runs/scenarios | — | — | — | — | — | — NO_LOADER |
| stock | /stock/dashboard | getStockDashboard | /api/v1/stock/dashboard | stock → /v1/stock/dashboard | ✓ `/v1/stock/dashboard` | ✓ | ✅ WIRED |
| stock | /stock/dashboard | getStockLedger | /api/v1/stock/ledger | stock → /v1/stock/ledger | ✓ `/v1/stock/ledger` | ✓ | ✅ WIRED |
| stock | /stock/items/new | — | — | — | — | — | — NO_LOADER |
| stock | /stock/ledger/new | — | — | — | — | — | — NO_LOADER |
| stock | /stock/ledger | getStockLedger | /api/v1/stock/ledger | stock → /v1/stock/ledger | ✓ `/v1/stock/ledger` | ✓ | ✅ WIRED |
| stock | /stock/list | getStockItems | /api/v1/stock/items | stock → /v1/stock/items | ✓ `/v1/stock/items` | ✓ | ✅ WIRED |
| stock | /stock | — | — | — | — | — | — NO_LOADER |
| telephony | /telephony/agents | — | — | — | — | — | — NO_LOADER |
| telephony | /telephony/calls | — | — | — | — | — | — NO_LOADER |
| telephony | /telephony/dispositions | — | — | — | — | — | — NO_LOADER |
| telephony | /telephony/list | — | — | — | — | — | — NO_LOADER |
| telephony | /telephony | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/code-lists/[code] | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/code-lists | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/consent-exchange | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/data-migration | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/org-hierarchy | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/overview | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/plans | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/positions | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/quotas | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/settings | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/stewardship | — | — | — | — | — | — NO_LOADER |
| tenant | /tenant/subscriptions | — | — | — | — | — | — NO_LOADER |
| tenant-admin | /tenant-admin/activation | — | — | — | — | — | — NO_LOADER |
| tenant-admin | /tenant-admin/ai-plugins | — | — | — | — | — | — NO_LOADER |
| tenant-admin | /tenant-admin/api-keys | getAPIKeys | /api/v1/admin/api-keys | admin → /v1/admin/api-keys | ✓ `/v1/admin/api-keys` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/audit | getTenantAuditLog | /api/v1/audit/events | audit → /v1/audit/events | ✓ `/v1/audit/events` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/audit | getTenantAuditSummary | /api/v1/audit/events/summary | audit → /v1/audit/events/summary | ✓ `/v1/audit/events/summary` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/breakglass/[id] | getBreakglassEvent | /api/v1/admin/breakglass/:param | admin → /v1/admin/breakglass/:param | ✓ `/v1/admin/breakglass/:id` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/breakglass | getBreakglassLog | /api/v1/admin/breakglass | admin → /v1/admin/breakglass | ✓ `/v1/admin/breakglass` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/compliance | getComplianceOverview | /api/v1/admin/compliance | admin → /v1/admin/compliance | ✓ `/v1/admin/compliance` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/data-export | getDataExports | /api/v1/admin/data-exports | admin → /v1/admin/data-exports | ✓ `/v1/admin/data-exports` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/data-export | getExportableModules | /api/v1/admin/data-export/modules | admin → /v1/admin/data-export/modules | ✓ `/v1/admin/data-export/modules` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/domain | getCustomDomains | /api/v1/admin/custom-domains | admin → /v1/admin/custom-domains | ✓ `/v1/admin/custom-domains` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/idp | getIdpProviders | /api/v1/admin/idp/providers | admin → /v1/admin/idp/providers | ✓ `/v1/admin/idp/providers` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/install | getInstallSteps | /api/v1/install/steps | install → /v1/install/steps | ✓ `/v1/install/steps` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/mfa | getMfaUsers | /api/v1/admin/mfa/users | admin → /v1/admin/mfa/users | ✓ `/v1/admin/mfa/users` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/notifications/channels | — | — | — | — | — | — NO_LOADER |
| tenant-admin | /tenant-admin/notifications | getNotificationPreferences | /api/notification/preferences | notification → /notifications/preferences | ✓ `/notifications/preferences` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/operations | getAdminOperationsDashboard | /api/v1/admin/operations | admin → /v1/admin/operations | ✓ `/v1/admin/operations` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/org-hierarchy | getOrgHierarchy | /api/v1/admin/org-hierarchy | admin → /v1/admin/org-hierarchy | ✓ `/v1/admin/org-hierarchy` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/org-type | getCurrentTenantOrgType | /api/v1/tenants/current | tenant → /v1/tenants/current | ✓ `/v1/tenants/current` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin | getTenantAdminDashboard | /api/v1/admin/health | admin → /v1/admin/health | ✓ `/v1/admin/health` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/plans | getDowngradeRequests | /api/v1/tenant/subscription/downgrade-requests | tenant-singular → /v1/tenant/subscription/downgrade-requests | ✓ `/v1/tenant/subscription/downgrade-requests` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/platform-config | — | — | — | — | — | — NO_LOADER |
| tenant-admin | /tenant-admin/readiness | getTenantAdminDashboard | /api/v1/admin/health | admin → /v1/admin/health | ✓ `/v1/admin/health` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/roles/[id] | getAdminRoleById | /api/policy/roles/:param | policy → /policy/roles/:param | ✓ `/policy/roles/:id` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/roles | getAdminRoles | /api/policy/roles | policy → /policy/roles | ✓ `/policy/roles` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/security | getSecurityOverview | /api/v1/admin/security/overview | admin → /v1/admin/security/overview | ✓ `/v1/admin/security/overview` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/sessions/[id] | getSessionById | /api/identity/sessions/:param | identity → /identity/sessions/:param | ✓ `/identity/sessions/:id` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/sessions | getActiveSessions | /api/identity/sessions | identity → /identity/sessions | ✓ `/identity/sessions` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/sessions | getSecurityOverview | /api/v1/admin/security/overview | admin → /v1/admin/security/overview | ✓ `/v1/admin/security/overview` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/settings | getTenantModules | /api/v1/admin/tenant/modules | admin → /v1/admin/tenant/modules | ✓ `/v1/admin/tenant/modules` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/settings | getCurrentTenantOrgType | /api/v1/tenants/current | tenant → /v1/tenants/current | ✓ `/v1/tenants/current` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/settings | getModuleSettings | /api/v1/admin/composition/settings | admin → /v1/admin/composition/settings | ✓ `/v1/admin/composition/settings` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/siem | getSiemAlerts | /api/v1/admin/siem/alerts | admin → /v1/admin/siem/alerts | ✓ `/v1/admin/siem/alerts` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/sso | getSsoProviders | /api/v1/admin/sso/providers | admin → /v1/admin/sso/providers | ✓ `/v1/admin/sso/providers` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/subscription | getSubscription | /api/v1/billing/subscriptions | billing → /v1/billing/subscriptions | ✓ `/v1/billing/subscriptions` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/subscription | getTenantInvoices | /api/v1/billing/invoices | billing → /v1/billing/invoices | ✓ `/v1/billing/invoices` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/usage | getUsageQuotas | /api/v1/admin/usage | admin → /v1/admin/usage | ✓ `/v1/admin/usage` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/users/[id] | getAdminUserById | /api/identity/users/:param | identity → /identity/users/:param | ✓ `/identity/users/:id` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/users | getAdminUsers | /api/identity/users | identity → /identity/users | ✓ `/identity/users` | ✓ | ✅ WIRED |
| tenant-admin | /tenant-admin/webhooks | getWebhooks | /api/v1/admin/webhooks | admin → /v1/admin/webhooks | ✓ `/v1/admin/webhooks` | ✓ | ✅ WIRED |
| themes | /themes/brand | — | — | — | — | — | — NO_LOADER |
| themes | /themes/branding | — | — | — | — | — | — NO_LOADER |
| themes | /themes | — | — | — | — | — | — NO_LOADER |
| themes | /themes/templates | — | — | — | — | — | — NO_LOADER |
| themes | /themes/tokens | getThemeTokens | /api/v1/themes/tokens | theme → /v1/themes/tokens | ✓ `/v1/themes/tokens` | ✓ | ✅ WIRED |
| visitor | /visitor/admin | — | — | — | — | — | — NO_LOADER |
| visitor | /visitor/guard | — | — | — | — | — | — NO_LOADER |
| visitor | /visitor/host/new | — | — | — | — | — | — NO_LOADER |
| visitor | /visitor/host | — | — | — | — | — | — NO_LOADER |
| visitor | /visitor | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/definitions/[id] | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/definitions | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/delegations/legacy | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/delegations | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/designer | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/instances/[id] | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/list | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow/my-tasks | — | — | — | — | — | — NO_LOADER |
| workflow | /workflow | — | — | — | — | — | — NO_LOADER |
| works | /works/approvals/aa/[id] | — | — | — | — | — | — NO_LOADER |
| works | /works/approvals/new | — | — | — | — | — | — NO_LOADER |
| works | /works/approvals | — | — | — | — | — | — NO_LOADER |
| works | /works/approvals/ts/[id] | — | — | — | — | — | — NO_LOADER |
| works | /works/approvals/ts-new | — | — | — | — | — | — NO_LOADER |
| works | /works/billing/[workId] | — | — | — | — | — | — NO_LOADER |
| works | /works/billing/account-compile | — | — | — | — | — | — NO_LOADER |
| works | /works/billing/bills/new | — | — | — | — | — | — NO_LOADER |
| works | /works/billing/measurements/new | — | — | — | — | — | — NO_LOADER |
| works | /works/billing/new-mb | — | — | — | — | — | — NO_LOADER |
| works | /works/billing | — | — | — | — | — | — NO_LOADER |
| works | /works/boq/[workId] | — | — | — | — | — | — NO_LOADER |
| works | /works/boq/new | — | — | — | — | — | — NO_LOADER |
| works | /works/boq | — | — | — | — | — | — NO_LOADER |
| works | /works/closure/new | — | — | — | — | — | — NO_LOADER |
| works | /works/closure | — | — | — | — | — | — NO_LOADER |
| works | /works/contractors/[id] | — | — | — | — | — | — NO_LOADER |
| works | /works/contractors/new | — | — | — | — | — | — NO_LOADER |
| works | /works/contractors | — | — | — | — | — | — NO_LOADER |
| works | /works/execution/[workId] | — | — | — | — | — | — NO_LOADER |
| works | /works/execution/issues/new | — | — | — | — | — | — NO_LOADER |
| works | /works/execution/issues | — | — | — | — | — | — NO_LOADER |
| works | /works/execution | — | — | — | — | — | — NO_LOADER |
| works | /works/execution/photos/new | — | — | — | — | — | — NO_LOADER |
| works | /works/execution/record-progress | — | — | — | — | — | — NO_LOADER |
| works | /works/masters | — | — | — | — | — | — NO_LOADER |
| works | /works/orders | — | — | — | — | — | — NO_LOADER |
| works | /works | — | — | — | — | — | — NO_LOADER |
| works | /works/proposals/[id] | — | — | — | — | — | — NO_LOADER |
| works | /works/proposals/new | — | — | — | — | — | — NO_LOADER |
| works | /works/proposals | — | — | — | — | — | — NO_LOADER |
| works | /works/reports | — | — | — | — | — | — NO_LOADER |
| works | /works/tenders/[id] | — | — | — | — | — | — NO_LOADER |
| works | /works/tenders/new | — | — | — | — | — | — NO_LOADER |
| works | /works/tenders | — | — | — | — | — | — NO_LOADER |
