import { components, type Component, type Summary } from "./summary";
import { readSummary } from "./read-summary";
import "./style.css";
const names: Record<Component, string> = {
  app_frontend: "Business app frontend",
  app_api: "Business API and database",
  web_frontend: "Public website frontend",
  web_inquiry: "Inquiries and database",
};
const el = (id: string) => document.getElementById(id);
const utc = (date: string) =>
  `${new Date(date).toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
function render(data: Summary | null) {
  const visible =
    data?.components ??
    components.map((id) => ({ id, lastCheck: null, healthy: null, days: [] }));
  const stale =
    !data || Date.now() - Date.parse(data.generatedAt) > 15 * 60_000;
  const states = visible.map((c) =>
    c.lastCheck && Date.now() - Date.parse(c.lastCheck) <= 15 * 60_000
      ? c.healthy
      : null,
  );
  const overall = el("overall"),
    checked = el("checked"),
    services = el("services"),
    incidentList = el("incidents");
  if (!overall || !checked || !services || !incidentList) return;
  overall.textContent =
    stale || states.some((s) => s === null)
      ? "Status unknown"
      : states.every(Boolean)
        ? "All services operational"
        : states.every((s) => s === false)
          ? "Services unavailable"
          : "Some services disrupted";
  checked.textContent = data
    ? `${stale ? "Status is stale. " : ""}Summary updated ${utc(data.generatedAt)}. ${data.monitorStart ? `Monitoring history from ${utc(data.monitorStart)}.` : "No monitoring history yet."}`
    : "No status information available. Missing checks are unknown.";
  services.replaceChildren();
  for (const c of visible) {
    const row = document.createElement("article");
    row.className = "service";
    const heading = document.createElement("div");
    heading.className = "service-heading";
    const title = document.createElement("h3");
    title.textContent = names[c.id];
    const state = document.createElement("span");
    const current =
      !stale &&
      c.lastCheck &&
      Date.now() - Date.parse(c.lastCheck) <= 15 * 60_000
        ? c.healthy
        : null;
    state.className = `state ${current === null ? "unknown" : current ? "good" : "bad"}`;
    state.textContent =
      current === null ? "Unknown" : current ? "Operational" : "Unavailable";
    heading.append(title, state);
    row.append(heading);
    const bars = document.createElement("div");
    bars.className = "bars";
    const today = Math.floor(Date.now() / 86400000) * 86400000;
    for (let i = 89; i >= 0; i--) {
      const day = new Date(today - i * 86400000).toISOString().slice(0, 10);
      const d = c.days.find((item) => item.day === day);
      const bar = document.createElement("span");
      const kind = !d
        ? "unknown"
        : d.healthy < d.observed
          ? "bad"
          : d.observed < d.expected
            ? "partial"
            : "good";
      bar.className = `bar ${kind}`;
      bar.tabIndex = 0;
      const label = d
        ? `${day} UTC: ${d.healthy} available of ${d.observed} checks; ${Math.max(0, d.expected - d.observed)} checks unknown`
        : `${day} UTC: no checks, unknown`;
      bar.setAttribute("aria-label", label);
      bar.title = label;
      bars.append(bar);
    }
    row.append(bars);
    const detail = document.createElement("p");
    detail.className = "detail";
    const observed = c.days.reduce((sum, d) => sum + d.observed, 0),
      healthy = c.days.reduce((sum, d) => sum + d.healthy, 0);
    detail.textContent = `${observed ? `${((healthy / observed) * 100).toFixed(1)}% of ${observed} observed checks available` : "No observed checks"} · Last check: ${c.lastCheck ? utc(c.lastCheck) : "unknown"}`;
    row.append(detail);
    services.append(row);
  }
  incidentList.replaceChildren();
  if (!data?.incidents.length) {
    const p = document.createElement("p");
    p.textContent = data
      ? "No incidents recorded in the available history."
      : "No status history available.";
    incidentList.append(p);
  }
  for (const incident of data?.incidents ?? []) {
    const article = document.createElement("article");
    article.className = "incident";
    const h = document.createElement("h3");
    h.textContent = `${names[incident.component]} interruption`;
    const p = document.createElement("p");
    p.textContent = `First failed check: ${utc(incident.startedAt)}. ${incident.endedAt ? `First recovery check: ${utc(incident.endedAt)}.` : "No recovery check recorded."} ${incident.previousCheck ? `Previous check: ${utc(incident.previousCheck)}.` : "Earlier boundary unknown."}`;
    article.append(h, p);
    incidentList.append(article);
  }
}
render(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let running = false;
async function refresh() {
  if (document.hidden || running) return;
  running = true;
  try {
    const response = await fetch("/api/status", {
      cache: "no-cache",
      signal: AbortSignal.timeout(8000),
    });
    const data = await readSummary(response);
    if (!data) throw new Error("unavailable");
    render(data);
    failures = 0;
  } catch {
    failures++;
    const overall = el("overall"),
      checked = el("checked");
    if (overall) overall.textContent = "Status unknown";
    document.querySelectorAll(".state").forEach((state) => {
      state.className = "state unknown";
      state.textContent = "Unknown";
    });
    if (checked)
      checked.textContent =
        "Status could not be refreshed. Please check again later.";
  } finally {
    running = false;
    if (!document.hidden)
      timer = setTimeout(
        refresh,
        Math.min(300000, 60000 * 2 ** Math.min(failures, 3)),
      );
  }
}
document.addEventListener("visibilitychange", () => {
  if (timer) clearTimeout(timer);
  if (!document.hidden) void refresh();
});
void refresh();
