import { useDeferredValue, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Scale, Search, X } from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { registerAccountKey } from "@/lib/query";
import { rawQualityStockQuery } from "@/lib/raw-register-queries";
import { useMasters } from "@/store/masters";
import { MetricStrip } from "@/ui/components/metric-strip";
import { Skeleton } from "@/ui/components/motion";
import {
  RegisterNoMatches,
  useRegisterWindow,
} from "@/ui/components/register-controls";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { KgValue } from "@/ui/components/detail-values";
import { RawStockStatus } from "@/ui/components/raw-stock-facts";
import { WorkPage } from "@/ui/components/work-page";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WeightInput } from "@/ui/components/weight-input";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import { referenceLabel } from "@/ui/lib/reference-label";
import { fmtInt } from "@kataria-syntex/shared/format";

type ViewFilter = "active" | "all";

function toGrams(kg: number): number {
  return Math.round(kg * 1000);
}

function parseCountedGrams(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > 100_000_000) return null;
  const rounded = Math.round(value * 1000);
  if (Math.abs(value * 1000 - rounded) > 1e-6) return null;
  return rounded;
}

export function RawQualityStockPage({
  onBack,
  onOpenStock,
}: {
  onBack: () => void;
  onOpenStock: (entryId: string) => void;
}) {
  const phone = useFormFactor();
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const activeCompanyId = useMasters((state) => state.activeCompanyId);
  const [filter, setFilter] = useState<ViewFilter>("active");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [countedByGroup, setCountedByGroup] = useState<Record<string, string>>(
    {},
  );

  const query = useQuery({
    ...rawQualityStockQuery(account, activeCompanyId),
    enabled: Boolean(account && activeCompanyId),
  });

  const groups = useMemo(() => query.data?.groups ?? [], [query.data?.groups]);
  const totals = useMemo(() => {
    let availableGrams = 0;
    let checkRequiredCount = 0;
    let differenceGrams = 0;
    let unweighedCount = 0;
    for (const group of groups) {
      availableGrams += toGrams(group.availableKg);
      checkRequiredCount += group.checkRequiredCount;
      differenceGrams += toGrams(group.differenceKg);
      unweighedCount += group.unweighedCount;
    }
    return {
      availableKg: availableGrams / 1000,
      checkRequiredCount,
      differenceKg: differenceGrams / 1000,
      unweighedCount,
    };
  }, [groups]);

  const visibleGroups = useMemo(() => {
    const words = deferredSearch
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return groups.filter((group) => {
      if (
        filter === "active" &&
        group.availableKg === 0 &&
        group.unweighedCount === 0 &&
        group.checkRequiredCount === 0 &&
        group.differenceKg === 0
      ) {
        return false;
      }
      if (!words.length) return true;
      const haystack = [
        group.denier ?? "no denier recorded",
        group.ownerName,
        ...group.sources.flatMap((source) => [
          source.entryKind === "opening_stock"
            ? "opening stock"
            : (source.supplierName ?? ""),
          source.lotNo ?? "",
          source.doNo ?? "",
          source.challanNo ?? "",
          source.invoiceNo ?? "",
        ]),
      ]
        .join(" ")
        .toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }, [groups, filter, deferredSearch]);

  // Window the tall group cards to the scroll area like the registers do:
  // each card keeps its measured height and the group spacing rides inside
  // the measured row (padding below every card except the last).
  const groupRows = useMemo(
    () =>
      visibleGroups.map((group) => ({
        id: `${group.denier ?? ""}:${group.ownerId}`,
        group,
      })),
    [visibleGroups],
  );
  const listRef = useRef<HTMLUListElement>(null);
  const groupsWindow = useRegisterWindow(groupRows, listRef, 300, {
    anchorIsList: true,
    enabled: groupRows.length > 0,
    windowKey: `${activeCompanyId}|${filter}|${deferredSearch}`,
  });

  return (
    <WorkPage
      id="quality-stock"
      width="standard"
      title="Stock by quality"
      description="Compare expected stock against counted yarn by quality and owner, then open a receipt to record an audited check."
      onBack={onBack}
    >
      <div className="work-page-form">
        <MetricStrip
          className="register-summary"
          label="Quality stock summary"
          metrics={[
            {
              label: "Available stock",
              value: query.data ? fmtKg(totals.availableKg) : undefined,
              unit: "kg",
              detail: totals.unweighedCount
                ? `${totals.unweighedCount} unweighed ${totals.unweighedCount === 1 ? "receipt" : "receipts"}`
                : undefined,
            },
            {
              label: "Checks needed",
              singular: "Check needed",
              value: query.data ? fmtInt(totals.checkRequiredCount) : undefined,
            },
            {
              label: "Check difference",
              value: query.data
                ? `${totals.differenceKg > 0 ? "+" : ""}${fmtKg(totals.differenceKg)}`
                : undefined,
              unit: "kg",
            },
          ]}
        />

        {query.error && (
          <ScreenNotice
            tone="error"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            }
          >
            {friendlyError(query.error, "Could not load quality stock.")}
          </ScreenNotice>
        )}

        <div className="flex flex-wrap items-end justify-between gap-(--space-grid)">
          {/* Phone searches these entries from the shell's Search page, so the
              scope choice keeps the row to itself. */}
          {!phone && (
            <Field className="min-w-56 flex-1">
              <FieldLabel htmlFor="quality-stock-search">
                Search quality, owner or reference
              </FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <Search aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  id="quality-stock-search"
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Denier, owner, lot, DO or challan"
                  autoComplete="off"
                  spellCheck={false}
                />
                {search.length > 0 && (
                  <InputGroupButton
                    size="icon-sm"
                    shape="circle"
                    className="ui-search-clear"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                  >
                    <X aria-hidden />
                  </InputGroupButton>
                )}
              </InputGroup>
            </Field>
          )}
          <SlidingChoiceGroup
            role="group"
            aria-label="Quality stock scope"
            className="w-fit"
          >
            {(
              [
                ["active", "Active & checks"],
                ["all", "All groups"],
              ] as const
            ).map(([value, label]) => {
              const active = filter === value;
              return (
                <Button
                  key={value}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={active}
                  data-choice-item=""
                  onClick={() => setFilter(value)}
                >
                  <SlidingChoiceIndicator active={active} />
                  {label}
                </Button>
              );
            })}
          </SlidingChoiceGroup>
        </div>

        {query.isPending && !query.error && (
          <DelayedSkeleton>
            <div
              role="status"
              aria-label="Loading quality stock…"
              className="flex flex-col gap-(--space-grid)"
            >
              {Array.from({ length: 3 }, (_, row) => (
                <div
                  key={row}
                  aria-hidden
                  className="ui-surface space-y-(--space-grid)"
                >
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-32 max-w-full" />
                    <Skeleton className="h-3 w-48 max-w-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-(--space-grid) md:grid-cols-3">
                    {Array.from({ length: 3 }, (_, fact) => (
                      <div key={fact} className="space-y-2">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-4 w-24" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </DelayedSkeleton>
        )}

        {query.data && groups.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Scale aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No stock by quality yet</EmptyTitle>
              <EmptyDescription>
                Receipts appear here grouped by quality.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {query.data && groups.length > 0 && visibleGroups.length === 0 && (
          <RegisterNoMatches
            onClear={() => {
              setSearch("");
              setFilter("all");
            }}
          />
        )}

        {visibleGroups.length > 0 && (
          <ul
            ref={listRef}
            className="register-virtual-list"
            style={{ height: groupsWindow.getTotalSize() }}
          >
            {groupsWindow.getVirtualItems().map((virtualRow) => {
              const groupRow = groupRows[virtualRow.index];
              const group = groupRow.group;
              const groupKey = groupRow.id;
              const countedText = countedByGroup[groupKey] ?? "";
              const countedGrams = parseCountedGrams(countedText);
              const varianceGrams =
                countedGrams === null
                  ? null
                  : countedGrams - toGrams(group.availableKg);

              return (
                <li
                  key={groupKey}
                  data-index={virtualRow.index}
                  ref={groupsWindow.measureElement}
                  className={
                    virtualRow.index === groupRows.length - 1
                      ? undefined
                      : "pb-(--space-group)"
                  }
                  style={{
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <section
                    className="ui-surface space-y-(--space-grid)"
                    aria-label={`${group.denier ?? "No denier recorded"} · ${group.ownerName}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-(--space-inline)">
                      <div className="min-w-0 space-y-1">
                        <h2 className="job-detail-title">
                          {group.denier ?? "No denier recorded"}
                        </h2>
                        <p className="text-(length:--text-meta) text-muted-foreground">
                          {group.ownerName}
                          {group.ownerType === "party" ? " (Party)" : ""} ·{" "}
                          {group.receiptCount}{" "}
                          {group.receiptCount === 1 ? "entry" : "entries"}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-(--space-inline)">
                        {group.openingCount > 0 && (
                          <Badge variant="secondary" className="status-badge">
                            {group.openingCount} opening
                          </Badge>
                        )}
                        {group.checkRequiredCount > 0 && (
                          <Badge variant="destructive" className="status-badge">
                            {group.checkRequiredCount}{" "}
                            {group.checkRequiredCount === 1
                              ? "check needed"
                              : "checks needed"}
                          </Badge>
                        )}
                        {group.unweighedCount > 0 && (
                          <Badge variant="warning" className="status-badge">
                            {group.unweighedCount} unweighed
                          </Badge>
                        )}
                      </div>
                    </div>

                    <dl className="job-facts">
                      <div className="min-w-0">
                        <dt>On receipt</dt>
                        <dd className="tabular-nums">
                          <KgValue kg={group.knownReceiptKg} />
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt>Already moved</dt>
                        <dd className="tabular-nums">
                          <KgValue kg={group.allocatedKg} />
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt>Expected available</dt>
                        <dd className="tabular-nums font-semibold">
                          <KgValue kg={group.availableKg} />
                        </dd>
                      </div>
                      {group.differenceKg !== 0 && (
                        <div className="min-w-0">
                          <dt>Check vs paper</dt>
                          <dd className="tabular-nums">
                            {group.differenceKg > 0 ? "+" : ""}
                            <KgValue kg={group.differenceKg} />
                          </dd>
                        </div>
                      )}
                    </dl>

                    <div className="grid items-end gap-(--space-grid) md:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor={`count-${groupKey}`}>
                          Physical count
                        </FieldLabel>
                        <WeightInput
                          id={`count-${groupKey}`}
                          label="Physical count"
                          unit="kg"
                          showUnit
                          value={countedText}
                          onChange={(next) =>
                            setCountedByGroup((prev) => ({
                              ...prev,
                              [groupKey]: next,
                            }))
                          }
                        />
                      </Field>
                      {varianceGrams !== null && (
                        <p
                          role="status"
                          className="text-(length:--text-body) tabular-nums"
                        >
                          {varianceGrams === 0
                            ? "Matches expected available stock."
                            : varianceGrams < 0
                              ? `Shortage: ${fmtKg(varianceGrams / 1000)} kg vs expected.`
                              : `Surplus: +${fmtKg(varianceGrams / 1000)} kg vs expected.`}
                        </p>
                      )}
                    </div>

                    {group.sources.length > 0 && (
                      <div className="space-y-(--space-inline) border-t border-border pt-(--surface-padding)">
                        {group.sources.map((source) => {
                          const label =
                            source.entryKind === "opening_stock"
                              ? "Opening stock"
                              : (source.supplierName ?? "No sender recorded");
                          const refs = [
                            source.lotNo &&
                              referenceLabel("Lot", source.lotNo).text,
                            source.doNo &&
                              referenceLabel("DO", source.doNo).text,
                            source.challanNo &&
                              referenceLabel("Challan", source.challanNo).text,
                            source.invoiceNo &&
                              referenceLabel("Inv", source.invoiceNo).text,
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            <div
                              key={source.entryId}
                              className="flex flex-wrap items-center justify-between gap-(--space-inline) py-1"
                            >
                              <div className="min-w-0">
                                <p className="text-(length:--text-body) font-medium">
                                  {label} · {fmtDay(source.date)}
                                </p>
                                <p className="text-(length:--text-meta) text-muted-foreground tabular-nums">
                                  {refs ? `${refs} · ` : ""}
                                  {source.stock.requiresCheck
                                    ? "Count needed"
                                    : source.stock.availableKg === null
                                      ? "Available: Unknown"
                                      : `Available: ${fmtKg(source.stock.availableKg)} kg`}
                                </p>
                              </div>
                              <div className="flex items-center gap-(--space-inline)">
                                <RawStockStatus stock={source.stock} />
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => onOpenStock(source.entryId)}
                                >
                                  Stock
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </WorkPage>
  );
}
