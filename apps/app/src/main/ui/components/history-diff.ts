import {
  CHALLAN_SERIES,
  challanRowWeights,
  packingBoxWeights,
} from "@kataria-syntex/shared/packing-challan-core";
import { doseTextFromGramsPerKg } from "@kataria-syntex/shared/recipe-dose";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  QUALITY_FAMILY_LABELS,
  SHADE_DEPTH_LABELS,
  SHADE_SYSTEM_LABELS,
  TARE_TYPE_LABELS,
  TUBE_MATERIAL_LABELS,
} from "@kataria-syntex/shared/master-normalize";
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { ColourProgramHistorySnapshot } from "@kataria-syntex/shared/colour-program";
import type {
  HistoryPayload,
  RawSnapshot,
} from "@kataria-syntex/shared/business";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import type { MasterInput } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import { formatReceiptWeight } from "@kataria-syntex/app-core/receipt-weights";

export const BLANK_FIELD_VALUE = "Not recorded";

export type DiffField = {
  key: string;
  label: string;
  value: string;
  blank?: boolean;
  identity?: string;
};
export type DiffRow = {
  key: string;
  label: string;
  before: string | null;
  after: string | null;
  beforeBlank: boolean;
  afterBlank: boolean;
};
import { fmtInt } from "@kataria-syntex/shared/format";

function isBlankInput(
  value: string | number | boolean | null | undefined,
): value is null | undefined | "" {
  return value === null || value === undefined || value === "";
}

const display = (value: string | number | boolean | null | undefined) =>
  isBlankInput(value)
    ? BLANK_FIELD_VALUE
    : typeof value === "boolean"
      ? value
        ? "Yes"
        : "No"
      : String(value);

export function diffField(
  key: string,
  label: string,
  value: string | number | boolean | null | undefined,
  identity?: string,
): DiffField {
  return {
    key,
    label,
    value: display(value),
    blank: isBlankInput(value),
    ...(identity !== undefined ? { identity } : {}),
  };
}

function isFieldBlank(field: DiffField | undefined): boolean {
  if (!field) return true;
  if (field.blank !== undefined) return field.blank;
  return field.value === "" || field.value === BLANK_FIELD_VALUE;
}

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
        before: a ? a.value : null,
        after: b ? b.value : null,
        beforeBlank: isFieldBlank(a),
        afterBlank: isFieldBlank(b),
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
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    {
      key: "sender",
      label: "Sender",
      value: data.supplierId
        ? (payload.partyNames[data.supplierId] ?? "Name unavailable")
        : BLANK_FIELD_VALUE,
      blank: !data.supplierId,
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
    diffField("lot", "Lot", data.lotNo),
    {
      key: "net",
      label: "Net",
      value: formatReceiptWeight(data.netKg),
      blank: false,
      identity: String(data.netKg),
    },
    {
      key: "gross",
      label: "Gross",
      value:
        data.grossKg === null ? BLANK_FIELD_VALUE : `${fmtKg(data.grossKg)} kg`,
      blank: data.grossKg === null,
      identity: String(data.grossKg),
    },
    {
      key: "tare",
      label: "Tare",
      value:
        data.tareKg === null ? BLANK_FIELD_VALUE : `${fmtKg(data.tareKg)} kg`,
      blank: data.tareKg === null,
      identity: String(data.tareKg),
    },
    diffField("denier", "Denier", data.denier),
    diffField("bags", "Bags", data.bags),
    {
      key: "eachBagKg",
      label: "Each bag weight",
      value:
        data.eachBagKg === null
          ? BLANK_FIELD_VALUE
          : `${fmtKg(data.eachBagKg)} kg`,
      blank: data.eachBagKg === null,
      identity: String(data.eachBagKg),
    },
    diffField("cones", "Cones", data.cones),
    diffField("boxes", "Boxes", data.boxes),
    diffField("doNo", "DO no", data.doNo),
    diffField("challan", "Godown challan no", data.challanNo),
    diffField("invoiceNo", "Supplier invoice no", data.invoiceNo),
    diffField(
      "creditNoteWithStock",
      "Credit note with stock",
      data.creditNoteWithStock,
      String(data.creditNoteWithStock),
    ),
    diffField("notes", "Notes", data.notes),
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
    diffField("financialYear", "Financial year", data.financialYear),
    {
      key: "source",
      label: "Source stock",
      value: data.lotNo ? `Lot ${data.lotNo}` : "Measured factory stock",
      identity: data.sourceBatchId,
    },
    diffField("customer", "Customer", data.customerName, data.customerId ?? ""),
    diffField("lot", "Lot number", data.lotNo),
    {
      key: "color",
      label: "Color",
      value: data.colorLabel || "Undyed / Raw",
      identity: data.colorId ?? "",
    },
    diffField("denier", "Denier / quality", data.denier),
    diffField(
      "tubeTare",
      "Tube tare",
      data.tubeTareLabel,
      `${data.tubeTareId ?? ""}:${data.tubeGrams}`,
    ),
    diffField(
      "boxTare",
      "Box tare",
      data.boxTareLabel,
      `${data.boxTareId ?? ""}:${data.boxGrams}`,
    ),
    diffField("remarks", "Remarks", data.remarks),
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
          `Tare ${fmtKg(weights.lessKg)} kg${box.manualLess ? " (manual)" : ""}`,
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
    diffField("financialYear", "Financial year", data.financialYear),
    {
      key: "party",
      label: "Party",
      value: data.partyName,
      identity: data.partyId,
    },
    diffField(
      "location",
      "Deliver at",
      data.deliveryLocationLabel,
      data.deliveryLocationId ?? "",
    ),
    diffField(
      "consignee",
      "Consignee / deliver at",
      [data.consigneeName, data.consigneeAddress].filter(Boolean).join(" · "),
      `${data.consigneePartyId ?? ""}:${data.consigneeName}:${data.consigneeAddress}`,
    ),
    diffField(
      "through",
      "Through",
      data.through,
      `${data.throughPartyId ?? ""}:${data.through}`,
    ),
    diffField("ppRrMrNo", "P/P / R.R / M.R. No.", data.ppRrMrNo),
    diffField("lrNo", "L.R. No.", data.lrNo),
    diffField("vehicle", "Vehicle no", data.vehicleNo),
    diffField("driver", "Driver", data.driver),
    diffField("eway", "E-way bill no", data.ewayBillNo),
    diffField(
      "broker",
      "Broker",
      data.broker,
      `${data.brokerId ?? ""}:${data.broker}`,
    ),
    diffField("buyersOrderNo", "Buyer's order number", data.buyersOrderNo),
    diffField("invoiceNo", "Invoice number", data.invoiceNo),
    diffField("hsn", "HSN code", data.hsnCode),
    diffField("remarks", "Remarks", data.remarks),
    diffField("reason", "Change reason", data.reason),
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
          `Tare ${fmtKg(weights.lessKg)} kg`,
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
  ) => fields.push(diffField(key, label, value, identity));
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
    add("tubeColor", "Tube nose color", data.tubeColor);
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

function orderStatusText(value: OrderStatus): string {
  return value === "in_progress"
    ? "In progress"
    : value.charAt(0).toUpperCase() + value.slice(1);
}

export function orderFields(order: OrderRecord): DiffField[] {
  const lines = [...order.lines].sort((a, b) => a.position - b.position);
  return [
    diffField("party", "Party", order.partyName, order.partyId),
    {
      key: "date",
      label: "Order date",
      value: fmtDay(order.date),
      blank: false,
      identity: order.date,
    },
    {
      key: "due",
      label: "Due / Delivery date",
      value: order.dueDate ? fmtDay(order.dueDate) : "Not set",
      blank: false,
      identity: order.dueDate ?? "",
    },
    diffField(
      "type",
      "Order type",
      order.orderType === "own_yarn"
        ? "Our yarn"
        : order.orderType === "party_yarn"
          ? "Party's yarn"
          : "Not specified",
    ),
    diffField(
      "location",
      "Delivery location",
      [order.deliveryLocationName, order.deliveryLocationAddress]
        .filter(Boolean)
        .join(" · "),
    ),
    diffField("reference", "Party reference", order.partyReference),
    diffField("notes", "Notes", order.notes),
    diffField("status", "Status", orderStatusText(order.status)),
    diffField("reason", "Status reason", order.statusReason),
    ...lines.flatMap((line, index) => {
      const itemNumber = index + 1;
      const prefix = `line:${itemNumber}`;
      const labelPrefix = `Item ${itemNumber}`;
      const colorValue =
        line.colorId === null
          ? "Undyed / Raw"
          : [
              line.colorName,
              line.colorCode,
              line.colorPartyName && line.colorPartyId !== order.partyId
                ? line.colorPartyName
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || "Name unavailable";
      return [
        diffField(
          `${prefix}:denier`,
          `${labelPrefix} denier / quality`,
          line.denier,
        ),
        {
          key: `${prefix}:color`,
          label: `${labelPrefix} color`,
          value: colorValue,
          blank: false,
          identity: line.colorId ?? "",
        },
        {
          key: `${prefix}:targetKg`,
          label: `${labelPrefix} target weight`,
          value:
            line.targetKg === null
              ? BLANK_FIELD_VALUE
              : `${fmtKg(line.targetKg)} kg`,
          blank: line.targetKg === null,
          identity: String(line.targetKg),
        },
        {
          key: `${prefix}:targetCones`,
          label: `${labelPrefix} target cones`,
          value:
            line.targetCones === null
              ? BLANK_FIELD_VALUE
              : `${fmtInt(line.targetCones)} ${line.targetCones === 1 ? "cone" : "cones"}`,
          blank: line.targetCones === null,
          identity: String(line.targetCones),
        },
        diffField(
          `${prefix}:status`,
          `${labelPrefix} status`,
          orderStatusText(line.status),
        ),
        diffField(
          `${prefix}:reason`,
          `${labelPrefix} status reason`,
          line.statusReason,
        ),
        diffField(`${prefix}:notes`, `${labelPrefix} note`, line.notes),
      ];
    }),
  ];
}

/**
 * One send's saved facts. Planned color groups keep one row each so a plan
 * change reads beside the weight and packaging changes.
 */
export function jobSendFields(data: JobSend): DiffField[] {
  return [
    diffField("number", "Send number", data.number),
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      blank: false,
      identity: data.date,
    },
    diffField("worker", "Worker", data.workerName, data.workerId),
    {
      key: "source",
      label: "Yarn source / lot",
      value: [data.ownerName, data.lotNo ? `Lot ${data.lotNo}` : null]
        .filter(Boolean)
        .join(" · "),
      identity: data.sourceBatchId,
    },
    diffField("denier", "Denier / quality", data.denier),
    {
      key: "gross",
      label: "Gross",
      value: `${fmtKg(data.grossKg)} kg`,
      blank: false,
      identity: String(data.grossKg),
    },
    {
      key: "tare",
      label: "Tare",
      value: `${fmtKg(data.lessKg)} kg`,
      blank: false,
      identity: String(data.lessKg),
    },
    {
      key: "net",
      label: "Net",
      value: `${fmtKg(data.netKg)} kg`,
      blank: false,
      identity: String(data.netKg),
    },
    diffField("bags", "Bags", data.bags),
    diffField("cones", "Cones", data.cones),
    {
      key: "allowance",
      label: "Send allowance",
      value:
        data.allowanceKg == null
          ? BLANK_FIELD_VALUE
          : `${fmtKg(data.allowanceKg)} kg`,
      blank: data.allowanceKg == null,
      identity: String(data.allowanceKg),
    },
    ...data.rows.map((row, index) => ({
      key: `group:${row.id}`,
      label: `Color group ${index + 1}`,
      value: [
        row.colorName ?? "Color not planned",
        row.cones === null ? "Unknown cones" : `${row.cones} cones`,
        row.plannedKg == null ? null : `${fmtKg(row.plannedKg)} kg plan`,
        row.deliveryPartyName ?? null,
        row.brokerName ? `Broker: ${row.brokerName}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    diffField("remarks", "Remarks", data.remarks),
  ];
}

/** One color program entry's saved planned facts, in plan-form order. */
export function colourProgramFields(
  entry: ColourProgramHistorySnapshot,
): DiffField[] {
  return [
    {
      key: "date",
      label: "Program date",
      value: fmtDay(entry.date),
      blank: false,
      identity: entry.date,
    },
    {
      key: "plannedKg",
      label: "Planned weight",
      value: `${fmtKg(entry.plannedKg)} kg`,
      blank: false,
      identity: String(entry.plannedKg),
    },
    diffField("denier", "Denier / quality", entry.denier),
    diffField("shade", "Shade", entry.colorName, entry.colorId ?? ""),
    diffField(
      "deliveryParty",
      "Delivery party",
      entry.deliveryPartyName,
      entry.deliveryPartyId ?? "",
    ),
    diffField("broker", "Broker", entry.brokerName, entry.brokerId ?? ""),
    diffField("worker", "Worker", entry.workerName, entry.workerId ?? ""),
    diffField("notes", "Notes", entry.notes),
  ];
}
