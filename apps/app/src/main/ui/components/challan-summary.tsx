import { useId, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import "./challan-summary.css";

type ChallanTotals = {
  boxes: number;
  cones: number;
  grossKg: number;
  packingTareKg: number;
  itemsKg: number;
  netKg: number;
  hasNegativeNet: boolean;
  /** Print-only challans count bags as well. */
  bags?: number;
};

export const EMPTY_CHALLAN_TOTALS: ChallanTotals = {
  boxes: 0,
  cones: 0,
  grossKg: 0,
  packingTareKg: 0,
  itemsKg: 0,
  netKg: 0,
  hasNegativeNet: false,
};

/** The foot of every challan form: remarks on the left, its totals on the right. */
export function ChallanFoot({
  totals,
  children,
}: {
  totals: ChallanTotals;
  children: ReactNode;
}) {
  const labelId = useId();
  const { packingTareKg, itemsKg, hasNegativeNet } = totals;
  const rows: { label: string; value: string; kg?: boolean; note?: string }[] =
    [
      { label: "Total boxes", value: fmtInt(totals.boxes) },
      ...(totals.bags
        ? [{ label: "Total bags", value: fmtInt(totals.bags) }]
        : []),
      { label: "Total cones", value: fmtInt(totals.cones) },
      { label: "Total gross weight", value: fmtKg(totals.grossKg), kg: true },
      {
        label: "Total tare weight",
        value: fmtKg(packingTareKg + itemsKg),
        kg: true,
        note:
          packingTareKg > 0 && itemsKg > 0
            ? `Packing ${fmtKg(packingTareKg)} + items ${fmtKg(itemsKg)}`
            : undefined,
      },
      { label: "Total net weight", value: fmtKg(totals.netKg), kg: true },
    ];
  return (
    <div className="challan-foot">
      <div className="challan-foot-notes">{children}</div>
      <section className="challan-foot-totals" aria-labelledby={labelId}>
        <p
          id={labelId}
          className="text-(length:--text-body) leading-snug font-medium"
        >
          Summary
        </p>
        <div
          className="challan-summary"
          data-invalid={hasNegativeNet || undefined}
        >
          <dl aria-live="polite">
            {rows.map((row) => (
              <div key={row.label}>
                <dt>
                  {row.label}
                  {row.note && (
                    <span className="challan-summary-note">{row.note}</span>
                  )}
                </dt>
                <dd>
                  {row.value}
                  {row.kg && <span className="challan-summary-unit"> kg</span>}
                </dd>
              </div>
            ))}
          </dl>
          {hasNegativeNet && (
            <p className="challan-summary-warning" role="status">
              <TriangleAlert aria-hidden />A box has more tare than gross
              weight.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
