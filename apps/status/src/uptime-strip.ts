import { expectedDailyChecks, type Summary } from "./summary";

type Service = Summary["components"][number];

export function uptimeStrip(
  service: Service,
  name: string,
  dates: string[],
  snapshotTime: number | null,
  selectedDate?: string,
) {
  const bars = document.createElement("div");
  bars.className = "bars";
  bars.setAttribute("role", "group");
  bars.setAttribute("aria-label", `${name} daily checks`);
  const picker = document.createElement("select");
  picker.className = "day-picker";
  picker.setAttribute("aria-label", `Show daily checks for ${name}`);
  const dayDetail = document.createElement("p");
  dayDetail.className = "detail day-detail";
  dayDetail.setAttribute("aria-live", "polite");

  const byDate = new Map(service.days.map((day) => [day.day, day]));
  let observed = 0;
  let healthy = 0;
  let expected = 0;
  const labels: string[] = [];
  const buttons = dates.map((date) => {
    const day = byDate.get(date);
    const available = day?.healthy ?? 0;
    const checked = day?.observed ?? 0;
    const scheduled =
      snapshotTime === null ? 0 : expectedDailyChecks(date, snapshotTime);
    observed += checked;
    healthy += available;
    expected += scheduled;

    const bar = document.createElement("button");
    bar.type = "button";
    const kind =
      checked === 0
        ? "unknown"
        : available < checked
          ? "bad"
          : checked < scheduled
            ? "partial"
            : "good";
    bar.className = `bar ${kind}`;
    bar.dataset.day = date;
    bar.tabIndex = -1;
    bar.setAttribute("aria-pressed", "false");
    const label = scheduled
      ? `${date} UTC: ${available} available of ${checked} observed checks, ${scheduled - checked} unknown.`
      : `${date} UTC: no checks, coverage unknown.`;
    labels.push(label);
    bar.setAttribute("aria-label", label);
    bars.append(bar);
    const option = document.createElement("option");
    option.value = date;
    option.textContent = `${date} UTC`;
    picker.append(option);
    return bar;
  });

  let selected = -1;
  function select(index: number, focus = false) {
    const button = buttons[index];
    const date = dates[index];
    const label = labels[index];
    if (!button || !date || !label) return;
    const previous = buttons[selected];
    if (previous && previous !== button) {
      previous.tabIndex = -1;
      previous.setAttribute("aria-pressed", "false");
    }
    selected = index;
    button.tabIndex = 0;
    button.setAttribute("aria-pressed", "true");
    picker.value = date;
    dayDetail.textContent = label;
    if (focus) button.focus();
  }
  for (const [index, button] of buttons.entries()) {
    button.addEventListener("focus", () => select(index));
    button.addEventListener("click", () => select(index));
  }
  bars.addEventListener("keydown", (event) => {
    let index: number;
    switch (event.key) {
      case "ArrowLeft":
        index = Math.max(0, selected - 1);
        break;
      case "ArrowRight":
        index = Math.min(buttons.length - 1, selected + 1);
        break;
      case "Home":
        index = 0;
        break;
      case "End":
        index = buttons.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    select(index, true);
  });
  picker.addEventListener("change", () => select(picker.selectedIndex));
  const previousIndex = dates.findIndex((date) => date === selectedDate);
  select(previousIndex < 0 ? dates.length - 1 : previousIndex);

  const coverage = [
    observed
      ? `${((healthy / observed) * 100).toFixed(1)}% available`
      : "No observed checks",
    ...(expected
      ? [`${observed} of ${expected} check slots observed over 90 days`]
      : []),
  ].join(" · ");
  return { bars, picker, dayDetail, coverage };
}
