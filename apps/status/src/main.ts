import {
  components,
  STALE_AFTER,
  utcDayWindow,
  type Component,
  type Summary,
} from "./summary";
import { readSummary } from "./read-summary";
import { uptimeStrip } from "./uptime-strip";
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

function renderOverview(data: Summary | null, refreshFailed: boolean) {
  const now = Date.now();
  const stale = !data || now - Date.parse(data.generatedAt) > STALE_AFTER;
  const referenceTime =
    refreshFailed && data ? Date.parse(data.generatedAt) : now;
  const states = (data?.components ?? []).map((service) =>
    (refreshFailed || !stale) &&
    service.lastCheck &&
    referenceTime - Date.parse(service.lastCheck) <= STALE_AFTER
      ? service.healthy
      : null,
  );
  const overall = el("overall");
  const checked = el("checked");
  if (!overall || !checked) return;
  const summary = states.includes(false)
    ? states.every((state) => state === false)
      ? "Services unavailable"
      : "Some services disrupted"
    : states.length && states.every((state) => state === true)
      ? "All services operational"
      : "Status unknown";
  overall.textContent = refreshFailed
    ? states.includes(false)
      ? `${summary} at last update`
      : "Status unknown"
    : summary;

  const notes = [];
  if (refreshFailed) notes.push("Status could not be refreshed.");
  if (data) {
    if (stale) notes.push("Status is stale.");
    if (refreshFailed) notes.push("Current service checks are unknown.");
    else if (states.includes(null))
      notes.push("Some current service checks are unknown.");
    notes.push(`Summary updated ${utc(data.generatedAt)}.`);
    notes.push(
      data.monitorStart
        ? `Monitoring history from ${utc(data.monitorStart)}.`
        : "No monitoring history yet.",
    );
  } else {
    notes.push("No status information available. Missing checks are unknown.");
  }
  checked.textContent = notes.join(" ");

  data?.components.forEach((service, index) => {
    const state = el(`state-${service.id}`);
    if (!state) return;
    const current = refreshFailed ? null : states[index];
    state.className = `state ${current == null ? "unknown" : current ? "good" : "bad"}`;
    state.textContent =
      current == null ? "Unknown" : current ? "Operational" : "Unavailable";
  });
}

function render(data: Summary | null) {
  const visible =
    data?.components ??
    components.map((id) => ({ id, lastCheck: null, healthy: null, days: [] }));
  const services = el("services");
  const incidentList = el("incidents");
  if (!services || !incidentList) return;
  const snapshotTime = data ? Date.parse(data.generatedAt) : null;
  const dates = utcDayWindow(snapshotTime ?? Date.now());
  let restoreFocus: HTMLElement | null = null;
  for (const service of visible) {
    const previous = el(`service-${service.id}`);
    const active = document.activeElement;
    const row = document.createElement("article");
    row.id = `service-${service.id}`;
    row.className = "service";
    const heading = document.createElement("div");
    heading.className = "service-heading";
    const title = document.createElement("h3");
    title.textContent = names[service.id];
    const state = document.createElement("span");
    state.id = `state-${service.id}`;
    state.className = "state unknown";
    state.textContent = "Unknown";
    heading.append(title, state);
    const { bars, picker, dayDetail, coverage } = uptimeStrip(
      service,
      names[service.id],
      dates,
      snapshotTime,
      previous?.querySelector<HTMLElement>('.bar[aria-pressed="true"]')?.dataset
        .day,
    );
    if (previous?.contains(active)) {
      restoreFocus =
        active instanceof HTMLSelectElement
          ? picker
          : bars.querySelector<HTMLElement>('.bar[tabindex="0"]');
    }
    const detail = document.createElement("p");
    detail.className = "detail";
    detail.textContent = `${coverage} · Last check: ${service.lastCheck ? utc(service.lastCheck) : "unknown"}`;
    row.append(heading, bars, picker, dayDetail, detail);
    if (previous) previous.replaceWith(row);
    else services.append(row);
  }
  restoreFocus?.focus({ preventScroll: true });
  renderOverview(data, false);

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
let snapshot: Summary | null = null;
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
    snapshot = data;
    failures = 0;
  } catch {
    failures++;
    renderOverview(snapshot, true);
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
