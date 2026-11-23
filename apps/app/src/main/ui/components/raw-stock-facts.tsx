import { fmtKg, type RawStockSummary } from "@kataria-syntex/shared";
import { formatReceiptWeight } from "@kataria-syntex/app-core";
import { Badge } from "./ui/badge";
import { ScreenNotice } from "./screen-notice";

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

export function RawStockFacts({ stock }: { stock: RawStockSummary }) {
  const facts = [
    { label: "Receipt net", value: formatReceiptWeight(stock.receiptKg) },
    { label: "Moved from source", value: `${fmtKg(stock.allocatedKg)} kg` },
    {
      label: "Paper balance",
      value: formatReceiptWeight(stock.receiptRemainingKg),
    },
    {
      label: "Available now",
      value: stock.allMaterialMoved
        ? "No material remaining"
        : formatReceiptWeight(stock.availableKg),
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
      <dl className="grid gap-4 rounded-(--radius-surface) border border-border bg-card p-4 md:grid-cols-2">
        {facts.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="mb-1 text-(length:--text-meta) text-muted-foreground">
              {label}
            </dt>
            <dd className="text-(length:--text-body) wrap-anywhere tabular-nums text-foreground">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {stock.requiresCheck ? (
        <ScreenNotice tone="error">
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
}
