// Shared poster for the platform's EXISTING alerting channel (infra/observability/alertmanager.yml).
// One implementation of channel selection + HTTP post, used by notify-alert-channel.mjs (DR drill)
// and fleet-liveness-sweep.mjs, so the env contract cannot drift between them:
//   ALERTMANAGER_SLACK_WEBHOOK  -> Slack incoming webhook ({ text })
//   ALERTMANAGER_URL            -> Alertmanager v2 API (POST /api/v2/alerts)
// The Slack webhook wins when both are set.

export async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${res.statusText}${text ? ` — ${text.slice(0, 500)}` : ""}`);
  }
}

/** Which channel is configured: "slack" | "alertmanager" | null. */
export function configuredChannel(env = process.env) {
  if (env.ALERTMANAGER_SLACK_WEBHOOK) return "slack";
  if (env.ALERTMANAGER_URL) return "alertmanager";
  return null;
}

/**
 * Post to the configured channel. `slackPayload` is the Slack body, `alertmanagerPayload` the v2 alert array.
 * Returns the channel used, or null when none is configured. Throws on a post failure.
 */
export async function postAlert({ slackPayload, alertmanagerPayload }, env = process.env) {
  const channel = configuredChannel(env);
  if (channel === "slack") await postJson(env.ALERTMANAGER_SLACK_WEBHOOK, slackPayload);
  else if (channel === "alertmanager") await postJson(`${env.ALERTMANAGER_URL.replace(/\/+$/, "")}/api/v2/alerts`, alertmanagerPayload);
  return channel;
}
