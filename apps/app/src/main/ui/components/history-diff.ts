import {
  CHALLAN_SERIES,
  challanRowWeights,
  doseTextFromGramsPerKg,
  fmtDay,
  fmtKg,
  packingBoxWeights,
  QUALITY_FAMILY_LABELS,
  SHADE_DEPTH_LABELS,
  SHADE_SYSTEM_LABELS,
  TARE_TYPE_LABELS,
  TUBE_MATERIAL_LABELS,
  type ChallanRecord,
  type HistoryPayload,
  type MasterInput,
  type PackingRecord,
  type RawSnapshot,
} from "@kataria-syntex/shared";
import { formatReceiptWeight } from "@kataria-syntex/app-core";

export type DiffField = {
  key: string;
  label: string;
  value: string;
  identity?: string;
};
type DiffRow = {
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
    {
      key: "entryKind",
      label: "Entry type",
      value: data.entryKind === "opening_stock" ? "Opening stock" : "Receipt",
    },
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
    {
      key: "eachBagKg",
      label: "Each bag weight",
      value: data.eachBagKg === null ? "Empty" : `${fmtKg(data.eachBagKg)} kg`,
      identity: String(data.eachBagKg),
    },
    { key: "cones", label: "Cheese (cones)", value: display(data.cones) },
    { key: "boxes", label: "Boxes", value: display(data.boxes) },
    { key: "doNo", label: "DO no", value: display(data.doNo) },
    {
      key: "challan",
      label: "Godown challan no",
      value: display(data.challanNo),
    },
    {
      key: "invoiceNo",
      label: "Supplier invoice no",
      value: display(data.invoiceNo),
    },
    {
      key: "creditNoteWithStock",
      label: "Credit note with stock",
      value: data.creditNoteWithStock ? "Yes" : "Empty",
      identity: String(data.creditNoteWithStock),
    },
    { key: "notes", label: "Notes", value: display(data.notes) },
  ];
}

export function packingFields(data: PackingRecord): DiffField[] {
  return [
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    {
      key: "financialYear",
      label: "Financial year",
      value: display(data.financialYear),
    },
    {
      key: "source",
      label: "Source stock",
      value: data.lotNo ? `Lot ${data.lotNo}` : "Measured factory stock",
      identity: data.sourceBatchId,
    },
    {
      key: "customer",
      label: "Customer",
      value: display(data.customerName),
      identity: data.customerId ?? "",
    },
    { key: "lot", label: "Lot number", value: display(data.lotNo) },
    {
      key: "color",
      label: "Color",
      value: data.colorLabel || "Undyed / Raw",
      identity: data.colorId ?? "",
    },
    { key: "denier", label: "Denier / quality", value: display(data.denier) },
    {
      key: "tubeTare",
      label: "Tube tare",
      value: display(data.tubeTareLabel),
      identity: `${data.tubeTareId ?? ""}:${data.tubeGrams}`,
    },
    {
      key: "boxTare",
      label: "Box tare",
      value: display(data.boxTareLabel),
      identity: `${data.boxTareId ?? ""}:${data.boxGrams}`,
    },
    { key: "remarks", label: "Remarks", value: display(data.remarks) },
    {
      key: "totals",
      label: "Batch totals",
      value: `${data.totalBoxes} ${data.totalBoxes === 1 ? "box" : "boxes"} · ${data.totalCones} cones · ${fmtKg(data.totalNetKg)} kg net`,
    },
    ...data.boxes.map((box, index) => {
      const weights = packingBoxWeights(box, data.tubeGrams, data.boxGrams);
      return {
        key: `box:${box.key}`,
        label: box.boxNo || `Box ${index + 1}`,
        value: [
          `Gross ${fmtKg(weights.grossKg)} kg`,
          `Less ${fmtKg(weights.lessKg)} kg${box.manualLess ? " (manual)" : ""}`,
          `Net ${fmtKg(weights.netKg)} kg`,
          `${weights.cones} cones`,
          box.isReject
            ? box.rejectNote
              ? `Reject (${box.rejectNote})`
              : "Reject"
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
}

const CHALLAN_LABELS: Record<keyof typeof CHALLAN_SERIES, string> = {
  delivery: "Delivery challan",
  job_send: "Job-worker document",
  return: "Return challan",
  custom: "Custom challan",
};

export function challanFields(data: ChallanRecord): DiffField[] {
  return [
    { key: "challanNo", label: "Challan no", value: data.challanNo },
    {
      key: "type",
      label: "Challan type",
      value:
        data.challanType === "custom" && data.customHeading
          ? `${CHALLAN_LABELS.custom} (${data.customHeading})`
          : CHALLAN_LABELS[data.challanType],
    },
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    {
      key: "financialYear",
      label: "Financial year",
      value: display(data.financialYear),
    },
    {
      key: "party",
      label: "Party",
      value: data.partyName,
      identity: data.partyId,
    },
    {
      key: "location",
      label: "Deliver at",
      value: display(data.deliveryLocationLabel),
      identity: data.deliveryLocationId ?? "",
    },
    {
      key: "consignee",
      label: "Consignee / Delivery At",
      value: display(
        [data.consigneeName, data.consigneeAddress].filter(Boolean).join(" · "),
      ),
      identity: `${data.consigneePartyId ?? ""}:${data.consigneeName}:${data.consigneeAddress}`,
    },
    {
      key: "through",
      label: "Through",
      value: display(data.through),
      identity: `${data.throughPartyId ?? ""}:${data.through}`,
    },
    {
      key: "ppRrMrNo",
      label: "P/P / R.R / M.R. No.",
      value: display(data.ppRrMrNo),
    },
    { key: "lrNo", label: "L.R. No.", value: display(data.lrNo) },
    { key: "vehicle", label: "Vehicle no", value: display(data.vehicleNo) },
    { key: "driver", label: "Driver", value: display(data.driver) },
    { key: "eway", label: "E-way bill no", value: display(data.ewayBillNo) },
    {
      key: "broker",
      label: "Broker",
      value: display(data.broker),
      identity: `${data.brokerId ?? ""}:${data.broker}`,
    },
    {
      key: "buyersOrderNo",
      label: "Buyer's Order No.",
      value: display(data.buyersOrderNo),
    },
    { key: "invoiceNo", label: "Invoice No.", value: display(data.invoiceNo) },
    { key: "hsn", label: "HSN code", value: display(data.hsnCode) },
    { key: "remarks", label: "Remarks", value: display(data.remarks) },
    { key: "reason", label: "Change reason", value: display(data.reason) },
    {
      key: "totals",
      label: "Totals",
      value: `${data.totalRows} ${data.totalRows === 1 ? "row" : "rows"} · ${data.totalCones} cones · ${fmtKg(data.totalNetKg)} kg net`,
    },
    ...data.rows.map((row, index) => {
      const weights = challanRowWeights(row);
      return {
        key: `row:${row.key}`,
        label: `Row ${index + 1}`,
        value: [
          row.boxNo ? `Box ${row.boxNo}` : null,
          row.lotNo ? `Lot ${row.lotNo}` : null,
          row.denier || null,
          row.colorLabel || "Undyed / Raw",
          row.bags ? `${row.bags} bags` : null,
          row.cones ? `${row.cones} cones` : null,
          `Gross ${fmtKg(weights.grossKg)} kg`,
          `Less ${fmtKg(weights.lessKg)} kg`,
          `Net ${fmtKg(weights.netKg)} kg`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
}

const ROLE_LABELS = {
  dye: "Dye",
  auxiliary: "Auxiliary",
  salt_alkali: "Salt / Alkali",
  other: "Other",
} as const;

export function masterFields(
  data: MasterInput,
  parties: { id: string; name: string }[],
  qualities: readonly { id: string; name: string }[] = [],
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
    add("shortCode", "Short code", data.shortCode);
    add("city", "City", data.city);
    add("state", "State", data.state);
    for (const tag of data.tags) add(`tag:${tag}`, "Tag", tag);
    add(
      "printName",
      "Print name on challans and stickers",
      data.printNameOnDocument,
    );
    add(
      "broker",
      "Default broker",
      data.defaultBrokerId
        ? (parties.find((party) => party.id === data.defaultBrokerId)?.name ??
            "Name unavailable")
        : null,
      data.defaultBrokerId ?? "",
    );
    add("bookingStation", "Booking station", data.bookingStation);
    add("godownAddress", "Godown address", data.godownAddress);
    add("distanceKm", "Distance (km)", data.distanceKm);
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
    add("shadeSystem", "Shade system", SHADE_SYSTEM_LABELS[data.shadeSystem]);
    add("depth", "Depth", data.depth ? SHADE_DEPTH_LABELS[data.depth] : null);
    add(
      "defaultQuality",
      "Default quality",
      data.defaultQualityId
        ? (qualities.find((quality) => quality.id === data.defaultQualityId)
            ?.name ?? "Name unavailable")
        : null,
      data.defaultQualityId ?? "",
    );
    for (const alias of data.aliases)
      add(`alias:${alias}`, "Other name", alias);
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
      add(`${prefix}:yarn`, `${label} · Denier / quality`, recipe.yarnName);
      add(`${prefix}:type`, `${label} · Yarn type`, recipe.yarnType);
      add(`${prefix}:labDip`, `${label} · Lab-dip reference`, recipe.labDipRef);
      add(`${prefix}:time`, `${label} · Time (minutes)`, recipe.timeMinutes);
      add(
        `${prefix}:temperature`,
        `${label} · Temperature (°C)`,
        recipe.temperatureC,
      );
      add(
        `${prefix}:liquorRatio`,
        `${label} · Liquor ratio`,
        recipe.liquorRatio,
      );
      add(`${prefix}:bathPh`, `${label} · Bath pH`, recipe.bathPh);
      add(
        `${prefix}:targetBatchKg`,
        `${label} · Target batch (kg)`,
        recipe.targetBatchKg,
      );
      add(`${prefix}:steps`, `${label} · Steps`, recipe.steps);
      recipe.items.forEach((item, index) => {
        add(
          `${prefix}:item:${index}:name`,
          `${label} · Ingredient ${index + 1}`,
          item.role ? `${item.name} (${ROLE_LABELS[item.role]})` : item.name,
        );
        add(
          `${prefix}:item:${index}:amount`,
          `${label} · Ingredient ${index + 1} (% on weight)`,
          doseTextFromGramsPerKg(item.gramsPerKg, "percent"),
        );
      });
    }
  }
  if (data.kind === "quality") {
    add(
      "family",
      "Family",
      data.family ? QUALITY_FAMILY_LABELS[data.family] : null,
    );
    add("denierOrCount", "Denier or count", data.denierOrCount);
    add("ply", "Ply", data.ply);
    add("qualityName", "Quality word", data.qualityName);
    add("hsnCode", "HSN code", data.hsnCode);
    add("tubeColor", "Tube nose colour", data.tubeColor);
    for (const alias of data.aliases)
      add(`alias:${alias}`, "Other name", alias);
  }
  if (data.kind === "tare_item") {
    add("type", "Type", TARE_TYPE_LABELS[data.type]);
    add(
      "material",
      "Tube material",
      data.material ? TUBE_MATERIAL_LABELS[data.material] : null,
    );
    add("grams", "Weight (g)", data.grams);
    add("active", "Active", data.active);
  }
  return fields;
}
