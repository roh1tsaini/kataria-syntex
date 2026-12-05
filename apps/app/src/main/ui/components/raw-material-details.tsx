import type { ReactNode } from "react";
import { RotateCcwClock, PencilLine, Scale, Trash } from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { RawStockSummary } from "@kataria-syntex/shared/raw-stock";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import { KgValue } from "./detail-values";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { RawStockStatus } from "./raw-stock-facts";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import "@/ui/styles/job-work.css";
import { fmtInt } from "@kataria-syntex/shared/format";

/**
 * The lead figure the Stock action also reports. A count that is needed and a
 * receipt with nothing left are states, not weights, so they take no unit.
 */
function remainingFigure(stock: RawStockSummary | undefined): {
  text: string;
  kg: boolean;
  muted: boolean;
} {
  if (!stock) return { text: "Unavailable", kg: false, muted: true };
  if (stock.requiresCheck)
    return { text: "Count needed", kg: false, muted: false };
  if (stock.allMaterialMoved) return { text: "None", kg: false, muted: false };
  if (stock.availableKg === null)
    return { text: "Unknown", kg: false, muted: true };
  return { text: fmtKg(stock.availableKg), kg: true, muted: false };
}

function countText(count: number, one: string, many: string) {
  return `${fmtInt(count)} ${count === 1 ? one : many}`;
}

type RawMaterialDetailsPageProps = {
  entry: RawEntry;
  /** The receipt's stock summary, from the register or its own detail read. */
  stock: RawStockSummary | undefined;
  canManage: boolean;
  /** Stock remains and the user may send, as the register's Send action decides. */
  sendable: boolean;
  onBack: () => void;
  onEdit: () => void;
  onSend: () => void;
  onStock: () => void;
  onHistory: () => void;
  onDelete: (entry: RawEntry) => void;
  deleting: boolean;
};

/**
 * The read-first receipt page: remaining stock beside the received net
 * weight, the facts the record actually has, and every action that used to
 * sit on the register row or its edit form.
 */
export function RawMaterialDetailsPage({
  entry,
  stock,
  canManage,
  sendable,
  onBack,
  onEdit,
  onSend,
  onStock,
  onHistory,
  onDelete,
  deleting,
}: RawMaterialDetailsPageProps) {
  const phone = useFormFactor();
  const openingStock = entry.entryKind === "opening_stock";
  const title = openingStock
    ? "Opening stock"
    : (entry.supplierName ?? "No sender recorded");
  const description = `${
    entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"
  } · ${fmtDay(entry.date)}`;
  const remaining = remainingFigure(stock);
  // Lot and date already sit in the page heading, so the facts skip them.
  const facts: { label: string; value: ReactNode }[] = [
    ...(entry.denier
      ? [{ label: "Denier / quality", value: entry.denier }]
      : []),
    ...(entry.doNo ? [{ label: "DO no", value: entry.doNo }] : []),
    ...(entry.challanNo
      ? [{ label: "Godown challan no", value: entry.challanNo }]
      : []),
    ...(entry.invoiceNo
      ? [{ label: "Supplier invoice no", value: entry.invoiceNo }]
      : []),
    {
      label: "Owner",
      value: (
        <span className="flex flex-wrap items-center gap-2">
          {entry.ownerName}
          {entry.ownerType === "party" && (
            <Badge variant="secondary" className="status-badge">
              Party&apos;s yarn
            </Badge>
          )}
        </span>
      ),
    },
    ...(entry.bags === null
      ? []
      : [
          {
            label: "Bags",
            value: (
              <>
                {countText(entry.bags, "bag", "bags")}
                {entry.eachBagKg !== null && (
                  <p className="job-fact-note">
                    {fmtKg(entry.eachBagKg)} kg each
                  </p>
                )}
              </>
            ),
          },
        ]),
    ...(entry.cones === null
      ? []
      : [{ label: "Cones", value: countText(entry.cones, "cone", "cones") }]),
    ...(entry.boxes === null
      ? []
      : [{ label: "Boxes", value: countText(entry.boxes, "box", "boxes") }]),
  ];
  const moreItems: MoreMenuItem[] = [
    {
      id: "edit-receipt",
      label: "Edit receipt",
      icon: PencilLine,
      disabled: deleting,
      onSelect: onEdit,
    },
    {
      id: "stock",
      label: "Stock",
      icon: Scale,
      disabled: deleting,
      onSelect: onStock,
    },
    {
      id: "change-history",
      label: "Change history",
      icon: RotateCcwClock,
      disabled: deleting,
      onSelect: onHistory,
    },
  ];
  const primary = sendable ? (
    <Button disabled={deleting} onClick={onSend}>
      Send to job worker
    </Button>
  ) : null;
  const actions = (
    <>
      <MoreMenu
        items={moreItems}
        label="More receipt actions"
        disabled={deleting}
      />
      {primary}
    </>
  );
  return (
    <WorkPage
      id="receipt-detail"
      width="compact"
      title={title}
      description={description}
      onBack={onBack}
      backDisabled={deleting}
    >
      <section className="ui-surface job-summary" aria-label="Receipt summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Left here</span>
            <div className="job-summary-figure">
              <span
                className={cn(
                  "job-summary-value",
                  remaining.muted && "text-muted-foreground",
                )}
              >
                {remaining.text}
                {remaining.kg && (
                  <>
                    {" "}
                    <span className="receipt-weight-unit">kg</span>
                  </>
                )}
              </span>
              {entry.creditNoteWithStock && (
                <Badge variant="secondary" className="status-badge">
                  Credit note
                </Badge>
              )}
              {stock && !stock.requiresCheck && (
                <RawStockStatus stock={stock} />
              )}
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Received net{" "}
              {entry.netKg === null ? "Unknown" : <KgValue kg={entry.netKg} />}
            </p>
          </div>
          {!phone && <div className="job-summary-actions">{actions}</div>}
        </div>
        <dl className="job-facts">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
        {entry.notes && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Notes</h3>
            <p>{entry.notes}</p>
          </div>
        )}
      </section>
      {canManage && (
        <div className="job-detail-danger">
          <LoadingButton
            variant="destructive-outline"
            loading={deleting}
            onClick={() => onDelete(entry)}
          >
            <Trash aria-hidden="true" />
            {openingStock ? "Delete opening stock" : "Delete receipt"}
          </LoadingButton>
        </div>
      )}
      {phone && (primary || moreItems.length > 0) && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}
    </WorkPage>
  );
}
