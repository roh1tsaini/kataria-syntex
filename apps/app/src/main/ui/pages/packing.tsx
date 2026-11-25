import { useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Info, PackageCheck, Plus, Trash2 } from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared";
import { useMasters } from "@/store/masters";
import {
  roundKg3,
  useDraftWorkspaces,
  type PackingDraft,
} from "@/store/draft-workspaces";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PackingForm } from "@/ui/components/packing-form";
import {
  RegisterActions,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";

type PackingLayer = { kind: "new" } | { kind: "edit"; id: string };

const packingLayers = createWorkLayers<PackingLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^edit:(.+)$/.exec(part);
    return match && isWorkLayerId(match[1])
      ? { kind: "edit", id: match[1] }
      : null;
  },
  (layer) => (layer.kind === "new" ? "new" : `edit:${layer.id}`),
);

export function PackingPage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const allDrafts = useDraftWorkspaces((state) => state.packingDrafts);
  const removePackingDraft = useDraftWorkspaces(
    (state) => state.removePackingDraft,
  );
  const phone = useFormFactor();
  const [params, setParams] = useSearchParams();
  const layers = useMemo(
    () => packingLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(packingLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  // Drafts belong to one company; without a company there is nothing to show.
  const drafts = useMemo(
    () =>
      companyId ? allDrafts.filter((row) => row.companyId === companyId) : [],
    [allDrafts, companyId],
  );

  const summary = useMemo(() => {
    let totalBoxes = 0;
    let totalNetKg = 0;
    for (const draft of drafts) {
      totalBoxes += draft.totalBoxes;
      totalNetKg += draft.totalNetKg;
    }
    return {
      batches: drafts.length,
      totalBoxes,
      totalNetKg: roundKg3(totalNetKg),
    };
  }, [drafts]);

  // The lot number opens the draft, so the row needs only Remove.
  const actionsFor = (row: PackingDraft): RegisterAction[] => [
    {
      label: "Remove",
      name: `Remove packing draft ${row.lotNo}`,
      icon: Trash2,
      onSelect: () => {
        removePackingDraft(row.id);
        toast.info("Packing draft removed", { description: row.lotNo });
      },
    },
  ];

  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Packing"
            description="Record packed cartons and boxes with gross, tare and net weights."
            action={
              <Button
                shape="capsule"
                className="page-primary-action"
                aria-label="New packing"
                disabled={!companyId}
                onClick={() => appendLayer({ kind: "new" })}
              >
                <Plus aria-hidden />
                <span>New packing</span>
              </Button>
            }
          />

          <MetricStrip
            className="register-summary"
            label="Packing summary"
            metrics={[
              {
                label: "Draft batches",
                value: summary.batches.toLocaleString("en-IN"),
              },
              {
                label: "Total boxes",
                value: summary.totalBoxes.toLocaleString("en-IN"),
              },
              {
                label: "Total net",
                value: fmtKg(summary.totalNetKg),
                unit: "kg",
              },
            ]}
          />

          <div className="register-note" role="note">
            <Info aria-hidden />
            <p>
              Drafts stay on this device until you close the app or sign out.
              Printing and saving to stock come later.
            </p>
          </div>

          <section className="register-section">
            <RegisterBar title="Drafts" count={drafts.length} />
            <RegisterCard>
              {drafts.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <PackageCheck aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>
                      {companyId
                        ? "No packing drafts yet"
                        : "Choose a company first"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {companyId
                        ? "Use New packing to enter the lot, tare weights and packed boxes."
                        : "Packing drafts belong to one company. Choose it from the company switcher."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : phone ? (
                <ul className="receipt-cards">
                  {drafts.map((row) => (
                    <li key={row.id} className="receipt-card">
                      <RegisterCardHeader
                        quantity={
                          <div className="receipt-weight">
                            <span className="receipt-weight-value">
                              {fmtKg(row.totalNetKg)} kg
                            </span>
                            <p className="receipt-weight-stock">
                              {row.totalBoxes}{" "}
                              {row.totalBoxes === 1 ? "box" : "boxes"}
                            </p>
                          </div>
                        }
                      >
                        <button
                          type="button"
                          className="receipt-title text-left"
                          onClick={() =>
                            appendLayer({ kind: "edit", id: row.id })
                          }
                        >
                          {row.lotNo}
                        </button>
                      </RegisterCardHeader>
                      <RegisterCardFacts
                        facts={[
                          fmtDay(row.date),
                          row.colorLabel || "Undyed / Raw",
                          row.denier || null,
                          `${row.totalCones} cones`,
                        ]}
                      />
                      <RegisterCardActions
                        status={
                          <div className="register-badges">
                            <Badge variant="secondary" className="status-badge">
                              Draft
                            </Badge>
                            {row.rejectBoxes > 0 && (
                              <Badge variant="warning" className="status-badge">
                                {row.rejectBoxes} reject
                              </Badge>
                            )}
                          </div>
                        }
                      >
                        <RegisterActions
                          record={row.lotNo}
                          actions={actionsFor(row)}
                          layout="card"
                        />
                      </RegisterCardActions>
                    </li>
                  ))}
                </ul>
              ) : (
                <RegisterTable label="Packing drafts">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Lot / Shade</th>
                        <th scope="col" className="register-col-date">
                          Date
                        </th>
                        <th scope="col">Boxes / Cones</th>
                        <th
                          scope="col"
                          className="numeric register-col-weight text-right"
                        >
                          Net kg
                        </th>
                        <th
                          scope="col"
                          className="register-col-actions text-right"
                        >
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {drafts.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <div className="min-w-0">
                              <button
                                type="button"
                                className="record-link"
                                onClick={() =>
                                  appendLayer({ kind: "edit", id: row.id })
                                }
                              >
                                {row.lotNo}
                              </button>
                              <div className="table-secondary">
                                {[
                                  row.colorLabel || "Undyed / Raw",
                                  row.denier || null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap tabular-nums text-muted-foreground">
                            {fmtDay(row.date)}
                          </td>
                          <td className="tabular-nums">
                            <div>
                              {row.totalBoxes}{" "}
                              {row.totalBoxes === 1 ? "box" : "boxes"} ·{" "}
                              {row.totalCones.toLocaleString("en-IN")} cones
                            </div>
                            {row.rejectBoxes > 0 && (
                              <div className="register-badges mt-1">
                                <Badge
                                  variant="warning"
                                  className="status-badge"
                                >
                                  {row.rejectBoxes} reject
                                </Badge>
                              </div>
                            )}
                          </td>
                          <td className="text-right font-semibold tabular-nums text-foreground">
                            {fmtKg(row.totalNetKg)} kg
                            <div className="table-secondary font-normal">
                              Gross {fmtKg(row.totalGrossKg)} · Less{" "}
                              {fmtKg(row.totalLessKg)}
                            </div>
                          </td>
                          <td className="register-col-actions">
                            <div className="register-row-actions">
                              <RegisterActions
                                record={row.lotNo}
                                actions={actionsFor(row)}
                                layout="row"
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </RegisterTable>
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>

      {layers.map((layer, index) => {
        const visible = index === layers.length - 1;
        const back = () => closeLayers(index);
        const existing =
          layer.kind === "edit"
            ? (drafts.find((row) => row.id === layer.id) ?? null)
            : null;
        return (
          <div
            key={`${layer.kind}-${layer.kind === "edit" ? layer.id : index}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {!companyId ? (
              <WorkPage
                id="packing-missing"
                width="compact"
                title="Choose a company"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  Packing drafts belong to one company. Choose it from the
                  company switcher, then start again.
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind === "edit" && !existing ? (
              <WorkPage
                id="packing-missing"
                width="compact"
                title="Packing draft not found"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  This draft is no longer on this device, or it belongs to
                  another company. Go back to Packing to start a new one.
                </ScreenNotice>
              </WorkPage>
            ) : (
              <PackingForm
                companyId={companyId}
                initialDraft={existing}
                onBack={back}
                onSaved={() => closeLayers(0)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
