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
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { MasterInput } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";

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

export function packingFields(data: PackingRecord): DiffField[] {
  return [
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    diffField("financialYear", "Financial year", data.financialYear),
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
  if (data.kind === "company") {
    add("address", "Address", data.address);
    add("phones", "Phone numbers", data.phones.join(", "));
    add("email", "Email", data.email);
    add("website", "Website", data.website);
    add("gstin", "GST number", data.gstin);
    add("pan", "PAN number", data.pan);
    add("terms", "Challan terms", data.terms);
  }
  if (data.kind === "party") {
    add("address", "Address", data.address);
    add("gstin", "GSTIN", data.gstin);
    add("mobile", "Mobile", data.mobile);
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
      "location",
      "Delivery location",
      [order.deliveryLocationName, order.deliveryLocationAddress]
        .filter(Boolean)
        .join(" · "),
    ),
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
 * One send's saved facts. Imported packed boxes and loose rows share the row
 * line, with the box source named first when the row came from stock.
 */
export function jobWorkSendFields(data: JobWorkSendRecord): DiffField[] {
  return [
    { key: "sendNo", label: "Send no", value: data.sendNo },
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    diffField("financialYear", "Financial year", data.financialYear),
    {
      key: "jobWorker",
      label: "Job worker",
      value: data.jobWorkerName,
      identity: data.jobWorkerId,
    },
    diffField("order", "Order", data.orderNo, data.orderId ?? ""),
    diffField(
      "dueDate",
      "Due date",
      data.dueDate ? fmtDay(data.dueDate) : null,
      data.dueDate ?? "",
    ),
    diffField("vehicle", "Vehicle no", data.vehicleNo),
    diffField("remarks", "Remarks", data.remarks),
    diffField("closed", "Closed by hand", data.closedManually),
    diffField("reason", "Change reason", data.reason),
    {
      key: "progress",
      label: "Received back",
      value: `${fmtKg(data.receivedGoodKg ?? 0)} kg good · ${fmtKg(data.receivedRejectKg ?? 0)} kg reject · ${fmtInt(data.receivedCones ?? 0)} cones`,
    },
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
          row.sourceBatchId ? "From packed box" : null,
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

/** One receive's saved facts, including its send links and packing state. */
export function jobWorkReceiveFields(data: JobWorkReceiveRecord): DiffField[] {
  return [
    { key: "receiveNo", label: "Receive no", value: data.receiveNo },
    {
      key: "date",
      label: "Date",
      value: fmtDay(data.date),
      identity: data.date,
    },
    diffField("financialYear", "Financial year", data.financialYear),
    {
      key: "jobWorker",
      label: "Job worker",
      value: data.jobWorkerName,
      identity: data.jobWorkerId,
    },
    diffField("workerChallanNo", "Worker challan no", data.workerChallanNo),
    diffField("order", "Order", data.orderNo, data.orderId ?? ""),
    diffField(
      "sendLinks",
      "Linked sends",
      data.sendLinks.map((link) => link.sendNo || link.sendId).join(", "),
    ),
    diffField("closeLinkedSends", "Closed linked sends", data.closeLinkedSends),
    diffField("alreadyPacked", "Already packed for sale", data.alreadyPacked),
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
    diffField("reason", "Change reason", data.reason),
    {
      key: "totals",
      label: "Totals",
      value: `${data.totalRows} ${data.totalRows === 1 ? "row" : "rows"} · ${data.totalCones} cones · ${fmtKg(data.totalGoodKg)} kg good · ${fmtKg(data.totalRejectKg)} kg reject · ${fmtKg(data.totalNetKg)} kg net`,
    },
    ...data.rows.map((row, index) => {
      const weights = packingBoxWeights(row, data.tubeGrams, data.boxGrams);
      return {
        key: `row:${row.key}`,
        label: row.boxNo ? `Box ${row.boxNo}` : `Row ${index + 1}`,
        value: [
          row.lotNo ? `Lot ${row.lotNo}` : null,
          row.denier || null,
          row.colorLabel || "Undyed / Raw",
          row.bags ? `${row.bags} bags` : null,
          `${weights.cones} cones`,
          `Gross ${fmtKg(weights.grossKg)} kg`,
          `Tare ${fmtKg(weights.lessKg)} kg${row.manualLess ? " (manual)" : ""}`,
          `Net ${fmtKg(weights.netKg)} kg`,
          row.isReject
            ? row.rejectNote
              ? `Reject (${row.rejectNote})`
              : "Reject"
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
}
