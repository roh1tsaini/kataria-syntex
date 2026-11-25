import { useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { FileSpreadsheet, Info, Plus, Trash2 } from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared";
import { useMasters } from "@/store/masters";
import {
  roundKg3,
  useDraftWorkspaces,
  type ChallanDraft,
} from "@/store/draft-workspaces";
import { CHALLAN_TYPE_ITEMS, ChallanForm } from "@/ui/components/challan-form";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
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

type ChallanLayer = { kind: "new" } | { kind: "edit"; id: string };

const challanLayers = createWorkLayers<ChallanLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^edit:(.+)$/.exec(part);
    return match && isWorkLayerId(match[1])
      ? { kind: "edit", id: match[1] }
      : null;
  },
  (layer) => (layer.kind === "new" ? "new" : `edit:${layer.id}`),
);

function challanTypeTitle(draft: ChallanDraft): string {
  if (draft.challanType === "custom" && draft.customHeading) {
    return draft.customHeading;
  }
  return (
    CHALLAN_TYPE_ITEMS.find((item) => item.value === draft.challanType)
      ?.label ?? "Challan"
  );
}

export function ChallansPage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const allDrafts = useDraftWorkspaces((state) => state.challanDrafts);
  const removeChallanDraft = useDraftWorkspaces(
    (state) => state.removeChallanDraft,
  );
  const phone = useFormFactor();
  const [params, setParams] = useSearchParams();
  const layers = useMemo(
    () => challanLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(challanLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  // Drafts belong to one company; without a company there is nothing to show.
  const drafts = useMemo(
    () =>
      companyId ? allDrafts.filter((row) => row.companyId === companyId) : [],
    [allDrafts, companyId],
  );

  const summary = useMemo(() => {
    let totalRows = 0;
    let totalNetKg = 0;
    for (const draft of drafts) {
      totalRows += draft.totalRows;
      totalNetKg += draft.totalNetKg;
    }
    return {
      challans: drafts.length,
      totalRows,
      totalNetKg: roundKg3(totalNetKg),
    };
  }, [drafts]);

  // The challan number opens the draft, so the row needs only Remove.
  const actionsFor = (row: ChallanDraft): RegisterAction[] => [
    {
      label: "Remove",
      name: `Remove challan draft ${row.challanNo}`,
      icon: Trash2,
      onSelect: () => {
        removeChallanDraft(row.id);
        toast.info("Challan draft removed", { description: row.challanNo });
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
            title="Challans"
            description="Prepare delivery, return and custom challans with item rows and live totals."
            action={
              <Button
                shape="capsule"
                className="page-primary-action"
                aria-label="New challan"
                disabled={!companyId}
                onClick={() => appendLayer({ kind: "new" })}
              >
                <Plus aria-hidden />
                <span>New challan</span>
              </Button>
            }
          />

          <MetricStrip
            className="register-summary"
            label="Challan summary"
            metrics={[
              {
                label: "Draft challans",
                value: summary.challans.toLocaleString("en-IN"),
              },
              {
                label: "Total rows",
                value: summary.totalRows.toLocaleString("en-IN"),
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
              Printing and PDF challans come later.
            </p>
          </div>

          <section className="register-section">
            <RegisterBar title="Drafts" count={drafts.length} />
            <RegisterCard>
              {drafts.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FileSpreadsheet aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>
                      {companyId
                        ? "No challan drafts yet"
                        : "Choose a company first"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {companyId
                        ? "Use New challan to fill in the party, transport and item rows. Totals add up for you."
                        : "Challan drafts and their numbers belong to one company. Choose it from the company switcher."}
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
                              {row.totalRows}{" "}
                              {row.totalRows === 1 ? "row" : "rows"}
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
                          <span className="record-id">{row.challanNo}</span> ·{" "}
                          {row.partyName}
                        </button>
                      </RegisterCardHeader>
                      <RegisterCardFacts
                        facts={[
                          fmtDay(row.date),
                          challanTypeTitle(row),
                          row.vehicleNo || null,
                          row.totalCones > 0 ? `${row.totalCones} cones` : null,
                        ]}
                      />
                      <RegisterCardActions
                        status={
                          <Badge variant="secondary" className="status-badge">
                            Draft
                          </Badge>
                        }
                      >
                        <RegisterActions
                          record={row.challanNo}
                          actions={actionsFor(row)}
                          layout="card"
                        />
                      </RegisterCardActions>
                    </li>
                  ))}
                </ul>
              ) : (
                <RegisterTable label="Challan drafts">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Challan / Party</th>
                        <th scope="col">Type / Date</th>
                        <th scope="col">Items / Counts</th>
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
                                <span className="record-id">
                                  {row.challanNo}
                                </span>{" "}
                                · {row.partyName}
                              </button>
                              {(row.deliveryLocationLabel || row.vehicleNo) && (
                                <div className="table-secondary">
                                  {[
                                    row.deliveryLocationLabel || null,
                                    row.vehicleNo || null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </div>
                              )}
                            </div>
                          </td>
                          <td>
                            <div>{challanTypeTitle(row)}</div>
                            <div className="table-secondary tabular-nums">
                              {fmtDay(row.date)}
                            </div>
                          </td>
                          <td className="tabular-nums">
                            {row.totalRows}{" "}
                            {row.totalRows === 1 ? "row" : "rows"}
                            {(row.totalBags > 0 || row.totalCones > 0) && (
                              <div className="table-secondary">
                                {[
                                  row.totalBags > 0 &&
                                    `${row.totalBags.toLocaleString("en-IN")} bags`,
                                  row.totalCones > 0 &&
                                    `${row.totalCones.toLocaleString("en-IN")} cones`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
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
                                record={row.challanNo}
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
                id="challan-missing"
                width="compact"
                title="Choose a company"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  Challan drafts belong to one company. Choose it from the
                  company switcher, then start again.
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind === "edit" && !existing ? (
              <WorkPage
                id="challan-missing"
                width="compact"
                title="Challan draft not found"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  This draft is no longer on this device, or it belongs to
                  another company. Go back to Challans to start a new one.
                </ScreenNotice>
              </WorkPage>
            ) : (
              <ChallanForm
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
