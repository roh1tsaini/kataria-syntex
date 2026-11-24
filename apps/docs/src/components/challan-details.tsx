import type { JSX, ReactNode } from "react";
import { fmtDay, fmtKg, type SharedChallan } from "@kataria-syntex/shared";

/**
 * Phone "Details" view: the printed challan read as labelled rows instead of a
 * scaled sheet. Labels, order and formatting come from
 * `packages/shared/src/job-challan.ts`, so a person comparing the screen with
 * the paper reads the same words and the same numbers.
 */

/** Printed empty-value glyph; the paper challan uses it for every blank field. */
const EMPTY = "—";

/** Printed note under the per-batch table: groups are planned, not weighed. */
const GROUPS_NOTE =
  "Weights and bags are recorded for the whole send; individual groups have not been weighed separately.";

/** Stable ids keep `aria-labelledby` working without a client-side hook. */
const ID = "challan-details";

/** One value line. Blank and missing values print the same dash, like the paper. */
function show(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY;
  const text = String(value);
  return text.trim() ? text : EMPTY;
}

/** "Paper tube · 8 g each" — the printed tare line, name and weight in one value. */
function tare(value: SharedChallan["tubeTare"]): string {
  return value ? `${value.name} · ${value.grams} g each` : EMPTY;
}

/** Colours once each, in planned order, the way the per-batch table lists them. */
function colors(challan: SharedChallan): string {
  const planned = challan.rows.map((row) => row.colorName ?? "Not planned");
  return show([...new Set(planned)].join(", "));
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

export function ChallanDetails({
  challan,
}: {
  challan: SharedChallan;
}): JSX.Element {
  const tares: Field[] = [
    { label: "Tube tare", value: tare(challan.tubeTare) },
    { label: "Bag tare", value: tare(challan.bagTare) },
  ];
  // The printed challan adds this line only when the less was typed by hand.
  if (challan.manualLess) {
    tares.push({ label: "Less entered manually", value: "Yes" });
  }

  const groups: Field[] = challan.rows.map((row, index) => ({
    label: `Group ${index + 1}`,
    value: `${show(row.cones)} cheese · ${row.colorName ?? "Not planned"}`,
  }));

  return (
    <div className="flex flex-col gap-6">
      <Group name="from" title="From">
        <Card>
          <Rows
            fields={[
              { label: "Name", value: show(challan.companyName) },
              {
                label: "Address",
                value: show(challan.companyAddress),
                lines: true,
              },
              { label: "GSTIN", value: show(challan.companyGstin) },
              { label: "PAN", value: show(challan.companyPan) },
              { label: "Mobile", value: show(challan.companyMobile) },
            ]}
          />
        </Card>
      </Group>

      <Group name="to" title="To">
        <Card>
          <Rows
            fields={[
              { label: "Party", value: show(challan.workerName) },
              {
                label: "Address",
                value: show(challan.workerAddress),
                lines: true,
              },
              { label: "GSTIN", value: show(challan.workerGstin) },
            ]}
          />
        </Card>
      </Group>

      <Group name="send" title="Send">
        <Card>
          <Rows
            fields={[
              { label: "Number", value: show(challan.number) },
              { label: "Date", value: fmtDay(challan.date) },
              { label: "Owner", value: show(challan.ownerName) },
              { label: "Bags", value: show(challan.bags) },
              { label: "Cheese", value: show(challan.cones) },
              { label: "Gross kg", value: fmtKg(challan.grossKg) },
              { label: "Less kg", value: fmtKg(challan.lessKg) },
              { label: "Nett kg", value: fmtKg(challan.netKg), strong: true },
              { label: "Denier", value: show(challan.denier) },
              { label: "Color", value: colors(challan) },
              { label: "Source lot", value: show(challan.lotNo) },
            ]}
          />
        </Card>
      </Group>

      {groups.length > 0 ? (
        <Group name="groups" title="Cone groups">
          <Card>
            <Rows fields={groups} />
          </Card>
          <p className="px-1 text-meta text-ink-soft">{GROUPS_NOTE}</p>
        </Group>
      ) : null}

      <Group name="tares" title="Tares">
        <Card>
          <Rows fields={tares} />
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

      {challan.companyTerms ? (
        <Group name="terms" title="Terms">
          <Card>
            <p className="px-4 py-3 text-meta whitespace-pre-wrap text-ink-soft [overflow-wrap:anywhere]">
              {challan.companyTerms}
            </p>
          </Card>
        </Group>
      ) : null}

      <Group name="issued" title="Issued by">
        <Card>
          <Rows fields={[{ label: "Name", value: show(challan.byName) }]} />
        </Card>
      </Group>
    </div>
  );
}
