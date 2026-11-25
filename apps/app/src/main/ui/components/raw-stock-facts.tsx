import { memo } from "react";
import { fmtKg, type RawStockSummary } from "@kataria-syntex/shared";
import { formatReceiptWeight } from "@kataria-syntex/app-core";
import { Badge } from "./ui/badge";
import { ScreenNotice } from "./screen-notice";
import "@/ui/styles/job-work.css";

export function RawStockStatus({
  stock,
  className,
}: {
  stock: RawStockSummary;
  className?: string;
}) {
  if (stock.requiresCheck)
    return (
      <Badge variant="destructive" className={className}>
        Stock check needed
      </Badge>
    );
  if (stock.differenceKg !== null && stock.differenceKg !== 0)
    return (
      <Badge variant="warning" className={className}>
        Stock difference
      </Badge>
    );
  return null;
}

export const RawStockFacts = memo(function RawStockFacts({
  stock,
}: {
  stock: RawStockSummary;
}) {
  const availableText = stock.allMaterialMoved
    ? "No material remaining"
    : formatReceiptWeight(stock.availableKg);
  const facts = [
    { label: "Receipt net", value: formatReceiptWeight(stock.receiptKg) },
    { label: "Moved from source", value: `${fmtKg(stock.allocatedKg)} kg` },
    {
      label: "Paper balance",
      value: formatReceiptWeight(stock.receiptRemainingKg),
    },
    ...(stock.latestCheck
      ? [
          {
            label: "At last physical check",
            value: `${fmtKg(stock.latestCheck.remainingKg)} kg`,
          },
        ]
      : []),
    ...(stock.differenceKg === null
      ? []
      : [
          {
            label: "Difference from paper",
            value: `${stock.differenceKg > 0 ? "+" : ""}${fmtKg(stock.differenceKg)} kg`,
          },
        ]),
  ];
  return (
    <div className="flex flex-col gap-4">
      <section className="ui-surface stock-summary" aria-label="Stock summary">
        <div className="stock-summary-head">
          <div className="stock-summary-lead">
            <span className="stock-summary-label">Available now</span>
            <span className="stock-summary-value">{availableText}</span>
          </div>
          <RawStockStatus stock={stock} />
        </div>
        <dl className="job-facts">
          {facts.map(({ label, value }) => (
            <div key={label} className="min-w-0">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {stock.requiresCheck ? (
        <ScreenNotice tone="warning">
          Check this source&apos;s remaining stock before moving more.
        </ScreenNotice>
      ) : stock.differenceKg !== null && stock.differenceKg !== 0 ? (
        <ScreenNotice>
          Documents and physical stock differ. Movements use the checked
          remainder.
        </ScreenNotice>
      ) : null}
    </div>
  );
});
