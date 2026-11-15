import type {
  HistoryPayload,
  MasterInput,
  RawSnapshot,
} from "@kataria-syntex/shared";
import { fmtDay, fmtKg } from "@kataria-syntex/shared";
import { formatReceiptWeight } from "@kataria-syntex/app-core";

export type DiffField = {
  key: string;
  label: string;
  value: string;
  identity?: string;
};
export type DiffRow = {
  key: string;
  label: string;
  before: string | null;
  after: string | null;
};
const display = (value: string | number | boolean | null | undefined) =>
  value === null || value === undefined || value === ""
    ? "Empty"
    : typeof value === "boolean"
      ? value
        ? "Yes"
        : "No"
      : String(value);

export function compareFields(
  before: DiffField[],
  after: DiffField[],
): DiffRow[] {
  const old = new Map(before.map((field) => [field.key, field]));
  const next = new Map(after.map((field) => [field.key, field]));
  return [...new Set([...old.keys(), ...next.keys()])].flatMap((key) => {
    const a = old.get(key);
    const b = next.get(key);
    if (a && b && (a.identity ?? a.value) === (b.identity ?? b.value))
      return [];
    return [
      {
        key,
        label: b?.label ?? a?.label ?? "",
        before: a?.value ?? null,
        after: b?.value ?? null,
      },
    ];
  });
}

export function rawFields(
  data: RawSnapshot,
  payload: HistoryPayload,
): DiffField[] {
  return [
    { key: "date", label: "Date", value: fmtDay(data.date) },
    {
      key: "sender",
      label: "Sender",
      value: data.supplierId
        ? (payload.partyNames[data.supplierId] ?? "Name unavailable")
        : "Empty",
      identity: data.supplierId ?? "",
    },
    {
      key: "owner",
      label: "Owner",
      value:
        payload.companyNames[data.ownerId] ??
        payload.partyNames[data.ownerId] ??
        "Name unavailable",
      identity: data.ownerId,
    },
    { key: "lot", label: "Lot", value: display(data.lotNo) },
    {
      key: "net",
      label: "Net",
      value: formatReceiptWeight(data.netKg),
      identity: String(data.netKg),
    },
    {
      key: "gross",
      label: "Gross",
      value: data.grossKg === null ? "Empty" : `${fmtKg(data.grossKg)} kg`,
      identity: String(data.grossKg),
    },
    {
      key: "tare",
      label: "Tare",
      value: data.tareKg === null ? "Empty" : `${fmtKg(data.tareKg)} kg`,
      identity: String(data.tareKg),
    },
    { key: "denier", label: "Denier", value: display(data.denier) },
    { key: "bags", label: "Bags", value: display(data.bags) },
    { key: "cones", label: "Cones", value: display(data.cones) },
    { key: "challan", label: "Challan", value: display(data.challanNo) },
    {
      key: "notes",
      label: "Notes / other references",
      value: display(data.notes),
    },
  ];
}

export function masterFields(
  data: MasterInput,
  parties: { id: string; name: string }[],
): DiffField[] {
  const fields: DiffField[] = [];
  const add = (
    key: string,
    label: string,
    value: string | number | boolean | null | undefined,
    identity?: string,
  ) => fields.push({ key, label, value: display(value), identity });
  add("name", "Name", data.name);
  if (data.kind === "company" || data.kind === "party") {
    add("address", "Address", data.address);
    add("gstin", "GSTIN", data.gstin);
    add("mobile", "Mobile", data.mobile);
  }
  if (data.kind === "company") {
    add("pan", "PAN", data.pan);
    add("terms", "Challan terms", data.terms);
  }
  if (data.kind === "party") {
    for (const tag of data.tags) add(`tag:${tag}`, "Tag", tag);
    for (const location of data.locations) {
      const prefix = `location:${location.id}`;
      const label = `Location: ${location.name}`;
      add(`${prefix}:name`, `${label} · Name`, location.name);
      add(`${prefix}:address`, `${label} · Address`, location.address);
      add(`${prefix}:default`, `${label} · Default`, location.isDefault);
    }
    if (data.jobWorker) {
      add(
        "capacity",
        "Job worker · Capacity (cones)",
        data.jobWorker.capacityCones,
      );
      add("alert", "Job worker · Alert days", data.jobWorker.alertDays);
    }
  }
  if (data.kind === "color") {
    add("code", "Code", data.code);
    add(
      "party",
      "Party",
      data.partyId
        ? (parties.find((party) => party.id === data.partyId)?.name ??
            "Name unavailable")
        : null,
      data.partyId ?? "",
    );
    add("notes", "Notes", data.notes);
    add("dark", "Dark shade", data.isDark);
    for (const recipe of data.recipes) {
      const prefix = `recipe:${recipe.id}`;
      const label = `Recipe: ${recipe.yarnName}`;
      add(`${prefix}:yarn`, `${label} · Yarn`, recipe.yarnName);
      add(`${prefix}:type`, `${label} · Yarn type`, recipe.yarnType);
      add(`${prefix}:time`, `${label} · Time (minutes)`, recipe.timeMinutes);
      add(
        `${prefix}:temperature`,
        `${label} · Temperature (°C)`,
        recipe.temperatureC,
      );
      add(`${prefix}:steps`, `${label} · Steps`, recipe.steps);
      recipe.items.forEach((item, index) => {
        add(
          `${prefix}:item:${index}:name`,
          `${label} · Ingredient ${index + 1}`,
          item.name,
        );
        add(
          `${prefix}:item:${index}:amount`,
          `${label} · Ingredient ${index + 1} (g/kg)`,
          item.gramsPerKg,
        );
      });
    }
  }
  if (data.kind === "tare_item") {
    add("type", "Type", data.type);
    add("grams", "Weight (g)", data.grams);
    add("active", "Active", data.active);
  }
  return fields;
}
