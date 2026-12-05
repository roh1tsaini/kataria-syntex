import { memo, type ReactNode } from "react";
import { fmtKg } from "@kataria-syntex/shared/format";
import type { RawStockSummary } from "@kataria-syntex/shared/raw-stock";
import { cn } from "@/ui/lib/cn";
import { Badge } from "./ui/badge";
import { KgValue, MutedValue } from "./detail-values";
import { ScreenNotice } from "./screen-notice";
import { MetricStrip } from "./metric-strip";
import "@/ui/styles/job-work.css";
import "@/ui/styles/screens.css";

export function RawStockStatus({
  stock,
  className,
}: {
  stock: RawStockSummary;
  className?: string;
}) {
  if (stock.requiresCheck)
    return (
      <Badge variant="destructive" className={cn("status-badge", className)}>
        Stock check needed
      </Badge>
    );
  if (stock.differenceKg !== null && stock.differenceKg !== 0)
    return (
      <Badge variant="warning" className={cn("status-badge", className)}>
        Stock difference
      </Badge>
    );
  return null;
}

export function RawStockFigures({ stock }: { stock?: RawStockSummary }) {
  return (
    <MetricStrip
      className="register-summary receipt-stock-figures"
      label="Stock summary"
      metrics={[
        stockWeight("On receipt", stock?.receiptKg),
        stockWeight("Already moved", stock?.allocatedKg),
        stock?.requiresCheck
          ? { label: "Left here", value: "Count needed" }
          : stock?.allMaterialMoved
            ? { label: "Left here", value: "None" }
            : stockWeight("Left here", stock?.availableKg),
      ]}
    />
  );
}

function stockWeight(label: string, kg: number | null | undefined) {
  if (kg === undefined) return { label, value: undefined };
  if (kg === null) return { label, value: "Unknown" };
  return { label, value: fmtKg(kg), unit: "kg" };
}

export const RawStockFacts = memo(function RawStockFacts({
  stock,
}: {
  stock: RawStockSummary;
}) {
  const facts: { label: string; value: ReactNode }[] = [
    ...(paperBalanceRepeatsLeftHere(stock)
      ? []
      : [
          {
            label: "Paper balance",
            value:
              stock.receiptRemainingKg === null ? (
                <MutedValue>Weight unknown</MutedValue>
              ) : (
                <KgValue kg={stock.receiptRemainingKg} />
              ),
          },
        ]),
    ...(stock.latestCheck
      ? [
          {
            label: "At last physical check",
            value: <KgValue kg={stock.latestCheck.remainingKg} />,
          },
        ]
      : []),
    ...(stock.differenceKg === null
      ? []
      : [
          {
            label: "Difference from paper",
            value: (
              <>
                {stock.differenceKg > 0 ? "+" : ""}
                <KgValue kg={stock.differenceKg} />
              </>
            ),
          },
        ]),
  ];
  const notice = stock.requiresCheck ? (
    <ScreenNotice tone="warning">
      Count what&apos;s left before moving more yarn.
    </ScreenNotice>
  ) : stock.differenceKg !== null && stock.differenceKg !== 0 ? (
    <ScreenNotice>
      Stock differs from the receipt. Use the counted balance for moves.
    </ScreenNotice>
  ) : null;
  if (!facts.length && !notice) return null;
  return (
    <div className="work-page-form">
      {notice}
      {facts.length > 0 && (
        <dl className="job-facts ui-surface" aria-label="Stock balances">
          {facts.map(({ label, value }) => (
            <div key={label} className="min-w-0">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
});

/**
 * Whether the paper balance is already the figure the summary leads with as
 * Left here. Before a physical check the two are the same number, so a
 * separate paper balance would only repeat it; it returns as soon as a check
 * or a difference gives the comparison something to say.
 */
function paperBalanceRepeatsLeftHere(stock: RawStockSummary): boolean {
  if (stock.latestCheck !== null || stock.requiresCheck) return false;
  const leftHere = stock.allMaterialMoved ? 0 : stock.availableKg;
  const paperBalance = stock.receiptRemainingKg;
  if (leftHere === null || paperBalance === null)
    return leftHere === paperBalance;
  return Math.round(leftHere * 1000) === Math.round(paperBalance * 1000);
}
