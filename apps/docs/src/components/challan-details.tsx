import type { JSX, ReactNode } from "react";
import {
  challanExtras,
  challanTotals,
} from "@kataria-syntex/shared/delivery-challan-html";
import {
  boxCell,
  printKg,
  printShortDate,
} from "@kataria-syntex/shared/print-format";
import type {
  SharedChallan,
  SharedDeliveryChallan,
} from "@kataria-syntex/shared/shared-documents";

/**
 * Phone "Details" view: the printed challan read as labelled rows instead of a
 * scaled sheet. Labels, order and formatting match the printed paper layout,
 * so a person comparing the screen with the paper reads the same words and numbers.
 */

/** Printed empty-value glyph; the paper challan uses it for every blank field. */
const EMPTY = "-";

/** Stable ids keep `aria-labelledby` working without a client-side hook. */
const ID = "challan-details";

/** One value line. Blank and missing values print the same dash, like the paper. */
function show(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY;
  const text = String(value);
  return text.trim() ? text : EMPTY;
}

type Field = {
  label: string;
  value: string;
  /** Addresses keep their line breaks and read best stacked under the label. */
  lines?: boolean;
  /** The figure a reader looks for first: nett weight. */
  strong?: boolean;
};

/**
 * Grouped list rows like the business app's phone cards: hairlines inset from
 * the left edge, label and value on one line, and multi-line values stacked
 * under their label so an address reads top to bottom.
 */
function Rows({ fields }: { fields: Field[] }): JSX.Element {
  return (
    <dl>
      {fields.map((field) => (
        <div
          key={field.label}
          className={`ml-4 flex min-h-11 border-t border-line pr-4 first:border-t-0 ${
            field.lines
              ? "flex-col gap-0.5 py-3"
              : "items-start justify-between gap-4 py-3"
          }`}
        >
          <dt
            className={`text-meta text-ink-soft ${field.lines ? "" : "min-w-22 shrink-0 pt-0.5"}`}
          >
            {field.label}
          </dt>
          {/* Plain classes, not `cn`: tailwind-merge reads `text-body` as a
              colour beside `text-ink` and would drop the size token. */}
          <dd
            className={`min-w-0 text-body tnum text-ink [overflow-wrap:anywhere]${
              field.lines ? " whitespace-pre-wrap" : " flex-1 text-right"
            }${field.strong ? " font-semibold" : ""}`}
          >
            {field.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Card({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-surface">
      {children}
    </div>
  );
}

/** A section title sits outside its card, so the grouping reads before the data. */
function Group({
  name,
  title,
  children,
}: {
  name: string;
  title: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section aria-labelledby={`${ID}-${name}`} className="flex flex-col gap-2">
      <h2
        id={`${ID}-${name}`}
        className="px-1 text-section font-semibold text-ink"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function DeliveryChallanDetails({
  challan,
}: {
  challan: SharedDeliveryChallan;
}): JSX.Element {
  const totals = challanTotals(challan.rows);
  const extras = challanExtras({
    ...challan,
    copies: ["Original", "Duplicate"],
  });
  const toFields: Field[] = [
    {
      label: "Party",
      value: challan.party.printName ? show(challan.party.name) : EMPTY,
    },
    ...(challan.party.printName
      ? [
          {
            label: "Address",
            value: show(challan.party.address),
            lines: true,
          },
          { label: "Mobile", value: show(challan.party.mobile) },
          { label: "GSTIN", value: show(challan.party.gstin) },
        ]
      : []),
    ...(challan.deliveryAt
      ? [
          {
            label: "Consignee / Delivery At",
            value: show(
              [challan.deliveryAt.name, challan.deliveryAt.address]
                .filter(Boolean)
                .join("\n"),
            ),
            lines: true,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <Group name="from" title="From">
        <Card>
          <Rows
            fields={[
              { label: "Name", value: show(challan.firm.name) },
              {
                label: "Address",
                value: show(challan.firm.address),
                lines: true,
              },
              { label: "GSTIN", value: show(challan.firm.gstin) },
              { label: "PAN", value: show(challan.firm.pan) },
              { label: "Mobile", value: show(challan.firm.mobile) },
            ]}
          />
        </Card>
      </Group>

      <Group name="to" title="To">
        <Card>
          <Rows fields={toFields} />
        </Card>
      </Group>

      <Group name="challan" title={challan.title}>
        <Card>
          <Rows
            fields={[
              { label: "Challan No.", value: show(challan.number) },
              {
                label: "Financial year",
                value: show(challan.financialYear),
              },
              { label: "Date", value: printShortDate(challan.date) },
              ...extras.map((extra) => ({
                label: extra.label,
                value: show(extra.value),
              })),
            ]}
          />
        </Card>
      </Group>

      <Group name="items" title="Items">
        <div className="flex flex-col gap-3">
          {challan.rows.map((row, index) => (
            <Card key={`${index}-${row.boxNo}-${row.lotNo}`}>
              <Rows
                fields={[
                  {
                    label: `Row ${index + 1}`,
                    value: show(boxCell(row.boxNo, row.bags)),
                  },
                  { label: "Lot No.", value: show(row.lotNo) },
                  { label: "Denier", value: show(row.denier) },
                  { label: "Color", value: show(row.color) },
                  { label: "Cheese", value: show(row.cheese) },
                  { label: "Gross Wt.", value: `${printKg(row.grossKg)} kg` },
                  { label: "Less Wt.", value: `${printKg(row.lessKg)} kg` },
                  {
                    label: "Nett Wt.",
                    value: `${printKg(row.netKg)} kg`,
                    strong: true,
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      </Group>

      <Group name="totals" title="Totals">
        <Card>
          <Rows
            fields={[
              { label: "Total Box", value: String(totals.boxes), strong: true },
              {
                label: "Total Cheese",
                value: String(totals.cheese),
                strong: true,
              },
              {
                label: "Total Gross Wt.",
                value: `${printKg(totals.grossKg)} kg`,
              },
              {
                label: "Total Less Wt.",
                value: `${printKg(totals.lessKg)} kg`,
              },
              {
                label: "Total Nett Wt.",
                value: `${printKg(totals.netKg)} kg`,
                strong: true,
              },
            ]}
          />
        </Card>
      </Group>

      {challan.remarks ? (
        <Group name="remarks" title="Remarks">
          <Card>
            <p className="px-4 py-3 text-body whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
              {challan.remarks}
            </p>
          </Card>
        </Group>
      ) : null}

      {challan.firm.terms ? (
        <Group name="terms" title="Terms">
          <Card>
            <p className="px-4 py-3 text-meta whitespace-pre-wrap text-ink-soft [overflow-wrap:anywhere]">
              {challan.firm.terms}
            </p>
          </Card>
        </Group>
      ) : null}
    </div>
  );
}

export function ChallanDetails({
  challan,
}: {
  challan: SharedChallan;
}): JSX.Element {
  return <DeliveryChallanDetails challan={challan} />;
}
