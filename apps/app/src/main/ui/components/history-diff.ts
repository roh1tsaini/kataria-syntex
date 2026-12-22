import {
  CHALLAN_SERIES,
  challanRowWeights,
  directRowWeights,
  formatTareAppliesTo,
  packingBoxWeights,
  packingTotals,
  parseKg,
} from "@kataria-syntex/shared/packing-challan-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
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

function tareItemsField(items: PackingRecord["tareItems"]): DiffField {
  return diffField(
    "tareItems",
    "Tare items",
    items
      .map(
        (item) =>
          `${item.label} · ${fmtKg(item.weightKg)} kg · ${formatTareAppliesTo(item.appliesTo)}`,
      )
      .join(", "),
    items
      .map((item) => `${item.id}:${item.weightKg}:${item.appliesTo}`)
      .join("|"),
  );
}

export function packingFields(data: PackingRecord): DiffField[] {
  const totals = packingTotals(data.boxes, data.tareItems);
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
    tareItemsField(data.tareItems),
    diffField("remarks", "Remarks", data.remarks),
    {
      key: "totals",
      label: "Batch totals",
      value: `${totals.totalBoxes} ${totals.totalBoxes === 1 ? "box" : "boxes"} · ${totals.totalCones} cones · ${fmtKg(totals.totalNetKg)} kg net`,
    },
    ...data.boxes.map((box, index) => {
      const weights = packingBoxWeights(box, data.tareItems);
      const baseTareKg = parseKg(box.baseTareKg);
      return {
        key: `box:${box.key}`,
        label: box.boxNo || `Box ${index + 1}`,
        value: [
          `Gross ${fmtKg(weights.grossKg)} kg`,
          baseTareKg > 0 && `Base tare ${fmtKg(baseTareKg)} kg`,
          `Tare ${fmtKg(weights.lessKg)} kg`,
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
    tareItemsField(data.tareItems),
    diffField("remarks", "Remarks", data.remarks),
    diffField("reason", "Change reason", data.reason),
    {
      key: "totals",
      label: "Totals",
      value: `${data.totalRows} ${data.totalRows === 1 ? "row" : "rows"} · ${data.totalCones} cones · ${fmtKg(data.totalNetKg)} kg net`,
    },
    ...data.rows.map((row, index) => {
      const weights = challanRowWeights(row, data.tareItems);
      const baseTareKg = parseKg(row.baseTareKg);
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
          !row.sourceBatchId &&
            baseTareKg > 0 &&
            `Base tare ${fmtKg(baseTareKg)} kg`,
          `Tare ${fmtKg(weights.lessKg)} kg`,
          `Net ${fmtKg(weights.netKg)} kg`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
}

export function masterFields(data: MasterInput): DiffField[] {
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
  }
  if (data.kind === "party") {
    add("address", "Address", data.address);
    add("gstin", "GSTIN", data.gstin);
    add("mobile", "Mobile", data.mobile);
    add("city", "City", data.city);
    add("state", "State", data.state);
    data.locations.forEach((location, index) => {
      add(
        `location:${location.id}`,
        `Delivery address ${index + 1}`,
        location.address,
      );
    });
    if (data.jobWorker) {
      add("alert", "Job worker · Alert days", data.jobWorker.alertDays);
    }
  }
  if (data.kind === "tare_item") {
    add("weightKg", "Weight (kg)", data.weightKg ?? 0);
    add("appliesTo", "Applies to", formatTareAppliesTo(data.appliesTo));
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
      "Delivery address",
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
          : line.colorName || "Name unavailable";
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
    { key: "sendNo", label: "Challan no", value: data.sendNo },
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
      const weights = directRowWeights(row.grossKg, row.lessKg);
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
    tareItemsField(data.tareItems),
    diffField("remarks", "Remarks", data.remarks),
    diffField("reason", "Change reason", data.reason),
    {
      key: "totals",
      label: "Totals",
      value: `${data.totalRows} ${data.totalRows === 1 ? "row" : "rows"} · ${data.totalCones} cones · ${fmtKg(data.totalGoodKg)} kg good · ${fmtKg(data.totalRejectKg)} kg reject · ${fmtKg(data.totalNetKg)} kg net`,
    },
    ...data.rows.map((row, index) => {
      const weights = packingBoxWeights(row, data.tareItems);
      const baseTareKg = parseKg(row.baseTareKg);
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
          baseTareKg > 0 && `Base tare ${fmtKg(baseTareKg)} kg`,
          `Tare ${fmtKg(weights.lessKg)} kg`,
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
