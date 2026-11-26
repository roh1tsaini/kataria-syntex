import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, Palette, Plus, Trash2, Truck } from "lucide-react";
import {
  canWork,
  colourProgramCreateSchema,
  colourProgramDeliveryCreateSchema,
  computeColourProgramPendingKg,
  fmtDay,
  fmtKg,
  IN_HOUSE_PARTY_ID,
  roundJobKg,
  type ColourProgramEntry,
  type ColourProgramQuery,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  randomId,
  toastSuccess,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { toast } from "@/ui/components/toast";
import {
  createColourProgramEntry,
  deleteColourProgramEntry,
  listMasterRecords,
  recordColourProgramDelivery,
} from "@/lib/business-api";
import { colourProgramListQuery } from "@/lib/job-sends-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { LoadingButton } from "@/ui/components/loading-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  RegisterToolbarSkeleton,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { WeightInput } from "@/ui/components/weight-input";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLoadingDelay } from "@/ui/hooks/use-loading-delay";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useLayerScrollMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import "@/ui/styles/job-work.css";

type ColourProgramSortKey = "date" | "pendingKg";

const SORT_OPTIONS: RegisterSortOption<ColourProgramSortKey>[] = [
  { label: "Newest first", sort: { key: "date", direction: "desc" } },
  { label: "Oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Most pending kg", sort: { key: "pendingKg", direction: "desc" } },
];

type ColourProgramLayer =
  { kind: "new" } | { kind: "detail"; id: string; deliver?: boolean };

const colourProgramLayers = createWorkLayers<ColourProgramLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(detail|deliver):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: "detail", id: match[2], deliver: match[1] === "deliver" }
      : null;
  },
  (layer) =>
    layer.kind === "new"
      ? "new"
      : `${layer.deliver ? "deliver" : "detail"}:${layer.id}`,
);

function shadeDisplay(
  entry: Pick<ColourProgramEntry, "colorCode" | "colorName">,
) {
  if (!entry.colorName) return "Shade not planned";
  return entry.colorCode
    ? `${entry.colorCode} · ${entry.colorName}`
    : entry.colorName;
}

function pendingBadge(entry: ColourProgramEntry) {
  if (entry.pendingKg < 0)
    return <Badge variant="secondary">Over-delivered</Badge>;
  if (entry.status === "delivered")
    return <Badge variant="success">Delivered</Badge>;
  if (entry.status === "partial")
    return <Badge variant="default">Partial</Badge>;
  return <Badge variant="outline">Pending</Badge>;
}

function NewColourProgramForm({
  companyId,
  workerOptions,
  deliveryPartyOptions,
  brokerOptions,
  colorOptions,
  denierOptions,
  onBack,
  onCreated,
}: {
  companyId: string;
  workerOptions: PickerOption[];
  deliveryPartyOptions: PickerOption[];
  brokerOptions: PickerOption[];
  colorOptions: PickerOption[];
  denierOptions: string[];
  onBack: () => void;
  onCreated: (entry: ColourProgramEntry) => void;
}) {
  const [date, setDate] = useState(todayIso);
  const [invalidDate, setInvalidDate] = useState(false);
  const [denier, setDenier] = useState("");
  const [colorId, setColorId] = useState<string | null>(null);
  const [plannedKg, setPlannedKg] = useState("");
  const [workerId, setWorkerId] = useState<string | null>(null);
  const [deliveryPartyId, setDeliveryPartyId] = useState<string | null>(null);
  const [brokerId, setBrokerId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const entryIdRef = useRef(randomId());
  usePendingSaveGuard(saving);

  const submit = async () => {
    if (saving) return;
    const rawKg = Number(plannedKg);
    const parsed = colourProgramCreateSchema.safeParse({
      id: entryIdRef.current,
      companyId,
      date,
      workerId,
      denier: denier.trim() || null,
      colorId,
      deliveryPartyId,
      brokerId,
      plannedKg: Number.isFinite(rawKg) ? rawKg : 0,
      notes: notes.trim() || null,
    });
    const nextErrors: Record<string, string> = {};
    if (invalidDate) nextErrors.date = "Choose a valid date.";
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        nextErrors[String(issue.path[0])] =
          issue.path[0] === "plannedKg"
            ? "Enter planned weight greater than zero."
            : issue.message;
      }
    }
    setFieldErrors(nextErrors);
    setError(null);
    if (!parsed.success || Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      const created = await createColourProgramEntry(parsed.data);
      toastSuccess("Colour program entry added");
      onCreated(created);
    } catch (failure) {
      setError(friendlyError(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkPage
      id="colour-program-new"
      width="form"
      title="Plan colour program"
      description="Track planned weight against deliveries per shade, delivery party and broker."
      onBack={() => !saving && onBack()}
      backDisabled={saving}
    >
      <form
        id="colour-program-form"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving} className="work-page-form">
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          <div className="job-field-grid">
            <DateField
              label="Program date"
              value={date}
              onChange={setDate}
              error={fieldErrors.date}
              onInvalidChange={setInvalidDate}
            />
            <Field data-invalid={Boolean(fieldErrors.plannedKg)}>
              <FieldLabel htmlFor="cp-planned-kg">Planned kg</FieldLabel>
              <WeightInput
                id="cp-planned-kg"
                label="Planned kg"
                unit="kg"
                value={plannedKg}
                onChange={setPlannedKg}
                aria-invalid={Boolean(fieldErrors.plannedKg)}
                placeholder="240"
              />
              {fieldErrors.plannedKg && (
                <FieldError>{fieldErrors.plannedKg}</FieldError>
              )}
            </Field>
          </div>
          <div className="job-field-grid">
            <Field>
              <FieldLabel htmlFor="cp-denier">Quality / Denier</FieldLabel>
              <Input
                id="cp-denier"
                value={denier}
                onChange={(event) => setDenier(event.target.value)}
                list="cp-denier-list"
                maxLength={60}
                placeholder="e.g. 300 LICHI"
              />
              <datalist id="cp-denier-list">
                {denierOptions.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </Field>
            <PickerField
              label="Shade"
              value={colorId}
              onChange={setColorId}
              options={colorOptions}
              optional
              placeholder="Choose shade"
            />
          </div>
          <PickerField
            label="Delivery party"
            value={deliveryPartyId}
            onChange={setDeliveryPartyId}
            options={deliveryPartyOptions}
            optional
            placeholder="Choose delivery party"
          />
          <div className="job-field-grid">
            <PickerField
              label="Broker"
              value={brokerId}
              onChange={setBrokerId}
              options={brokerOptions}
              optional
              placeholder="Choose broker"
            />
            <PickerField
              label="Dyer / Job worker"
              value={workerId}
              onChange={setWorkerId}
              options={workerOptions}
              optional
              placeholder="Choose worker"
            />
          </div>
          <Field>
            <FieldLabel htmlFor="cp-notes">Notes</FieldLabel>
            <Input
              id="cp-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={500}
              placeholder="Tube, batch or delivery note"
            />
          </Field>
        </fieldset>
      </form>
      <div className="work-page-actions">
        <LoadingButton
          type="submit"
          form="colour-program-form"
          loading={saving}
        >
          Save colour program
        </LoadingButton>
      </div>
    </WorkPage>
  );
}

function ColourProgramDetails({
  entry,
  canManage,
  initialDeliver = false,
  onBack,
  onUpdated,
  onDeleted,
}: {
  entry: ColourProgramEntry;
  canManage: boolean;
  initialDeliver?: boolean;
  onBack: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
}) {
  const [date, setDate] = useState(todayIso);
  const [kg, setKg] = useState("");
  const [challanNo, setChallanNo] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deliveryIdRef = useRef(randomId());
  const { confirm, dialog } = useConfirm();
  usePendingSaveGuard(saving || deleting);

  const previewPending = useMemo(() => {
    const num = Number(kg);
    if (!kg.trim() || !Number.isFinite(num) || num <= 0) return null;
    return computeColourProgramPendingKg(
      entry.plannedKg,
      roundJobKg(entry.deliveredKg + num),
    );
  }, [entry.deliveredKg, entry.plannedKg, kg]);

  const submitDelivery = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const rawKg = Number(kg);
    const parsed = colourProgramDeliveryCreateSchema.safeParse({
      id: deliveryIdRef.current,
      companyId: entry.companyId,
      entryId: entry.id,
      date,
      kg: Number.isFinite(rawKg) ? rawKg : 0,
      challanNo: challanNo.trim() || null,
      notes: notes.trim() || null,
    });
    if (!parsed.success) {
      setError("Enter a delivery weight greater than zero and a valid date.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordColourProgramDelivery(parsed.data);
      deliveryIdRef.current = randomId();
      setKg("");
      setChallanNo("");
      setNotes("");
      toastSuccess("Delivery recorded");
      onUpdated();
    } catch (failure) {
      setError(friendlyError(failure));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (deleting) return;
    await confirm({
      title: "Remove colour program entry?",
      description:
        "This hides the planned colour program entry and its recorded deliveries from active reports.",
      confirmLabel: "Remove entry",
      destructive: true,
      onConfirm: async () => {
        setDeleting(true);
        try {
          await deleteColourProgramEntry(entry.companyId, entry.id);
          toastSuccess("Colour program entry removed");
          onDeleted();
        } catch (failure) {
          toast.error("Could not remove entry", {
            description: friendlyError(failure),
          });
          throw failure;
        } finally {
          setDeleting(false);
        }
      },
    });
  };

  return (
    <WorkPage
      id="colour-program-details"
      width="compact"
      title={shadeDisplay(entry)}
      description={`${fmtDay(entry.date)}${entry.denier ? ` · ${entry.denier}` : ""}`}
      onBack={() => !(saving || deleting) && onBack()}
      backDisabled={saving || deleting}
    >
      <section className="ui-surface job-summary" aria-label="Program balance">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">
              Pending (Plan - Delivered)
            </span>
            <span className="job-summary-value">
              {fmtKg(entry.pendingKg)} kg
            </span>
          </div>
          {pendingBadge(entry)}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Planned weight</dt>
            <dd>{fmtKg(entry.plannedKg)} kg</dd>
          </div>
          <div>
            <dt>Delivered so far</dt>
            <dd>{fmtKg(entry.deliveredKg)} kg</dd>
          </div>
          <div>
            <dt>Dyer / Worker</dt>
            <dd>
              {entry.workerName ?? "Not assigned"}
              {entry.sendNumber ? (
                <>
                  {" · "}
                  <Link
                    className="record-link"
                    to={`/job-work?task=detail:${encodeURIComponent(entry.sendId ?? "")}`}
                  >
                    {entry.sendNumber}
                  </Link>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Delivery party</dt>
            <dd>{entry.deliveryPartyName ?? "Not assigned"}</dd>
          </div>
          <div>
            <dt>Broker</dt>
            <dd>{entry.brokerName ?? "Direct / None"}</dd>
          </div>
          {entry.notes && (
            <div>
              <dt>Notes</dt>
              <dd>{entry.notes}</dd>
            </div>
          )}
        </dl>
      </section>

      {canManage && (
        <section className="ui-surface job-detail-section">
          <DisclosureRow
            summary="Record delivery"
            openWhen={initialDeliver || entry.deliveries.length === 0}
          >
            <form
              className="work-page-form"
              onSubmit={(e) => void submitDelivery(e)}
            >
              {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
              <div className="job-field-grid">
                <DateField
                  label="Delivery date"
                  value={date}
                  onChange={setDate}
                />
                <Field>
                  <FieldLabel htmlFor="cp-deliver-kg">Delivered kg</FieldLabel>
                  <WeightInput
                    id="cp-deliver-kg"
                    label="Delivered kg"
                    unit="kg"
                    value={kg}
                    onChange={setKg}
                    placeholder="e.g. 80"
                  />
                </Field>
              </div>
              <div className="job-field-grid">
                <Field>
                  <FieldLabel htmlFor="cp-deliver-challan">
                    Challan / dispatch ref
                  </FieldLabel>
                  <Input
                    id="cp-deliver-challan"
                    value={challanNo}
                    onChange={(event) => setChallanNo(event.target.value)}
                    maxLength={60}
                    placeholder="Challan no"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="cp-deliver-notes">Notes</FieldLabel>
                  <Input
                    id="cp-deliver-notes"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    maxLength={500}
                    placeholder="Delivery note"
                  />
                </Field>
              </div>
              {previewPending !== null && (
                <p className="text-(length:--text-meta) text-muted-foreground tabular-nums">
                  Pending after this delivery: {fmtKg(previewPending)} kg
                </p>
              )}
              <LoadingButton type="submit" loading={saving}>
                Save delivery
              </LoadingButton>
            </form>
          </DisclosureRow>
        </section>
      )}

      <section className="ui-surface job-detail-section">
        <h2 className="job-detail-title">
          Deliveries ({entry.deliveries.length})
        </h2>
        {entry.deliveries.length === 0 ? (
          <p className="job-detail-empty">No deliveries recorded yet.</p>
        ) : (
          <ul className="job-list">
            {entry.deliveries.map((delivery) => (
              <li key={delivery.id}>
                <span className="job-list-name">
                  {fmtDay(delivery.date)}
                  {delivery.challanNo ? ` · ${delivery.challanNo}` : ""}
                  {delivery.notes ? ` · ${delivery.notes}` : ""}
                </span>
                <span className="job-list-value">{fmtKg(delivery.kg)} kg</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManage && !entry.sendId && (
        <div className="work-page-actions">
          <Button
            variant="destructive-outline"
            disabled={saving || deleting}
            onClick={() => void remove()}
          >
            <Trash2 aria-hidden />
            Remove entry
          </Button>
        </div>
      )}
      {dialog}
    </WorkPage>
  );
}

export function ColourProgramPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const colorsQuery = useQuery({
    queryKey: ["masters", "color", account],
    queryFn: ({ signal }) => listMasterRecords("color", signal),
    enabled: Boolean(account),
  });
  const canManage = canWork(user, "job_work.manage");
  const phone = useFormFactor();
  const rootRef = useRef<HTMLDivElement>(null);
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [sort, setSort] = useState<RegisterSort<ColourProgramSortKey>>({
    key: "date",
    direction: "desc",
  });
  const [statusFilter, setStatusFilter] =
    useState<ColourProgramQuery["status"]>("all");
  const [workerFilter, setWorkerFilter] = useState("");
  const [deliveryFilter, setDeliveryFilter] = useState("");
  const [brokerFilter, setBrokerFilter] = useState("");

  const layers = useMemo(
    () => colourProgramLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    colourProgramLayers,
    setParams,
  );
  useLayerScrollMemory(rootRef, layers.length);

  const queryCriteria: ColourProgramQuery = useMemo(
    () => ({
      company: companyId ?? "",
      q: deferredSearch.trim() || undefined,
      status: statusFilter,
      workerId: workerFilter || undefined,
      deliveryPartyId: deliveryFilter || undefined,
      brokerId: brokerFilter || undefined,
    }),
    [
      companyId,
      deferredSearch,
      statusFilter,
      workerFilter,
      deliveryFilter,
      brokerFilter,
    ],
  );

  const listQuery = useQuery({
    ...colourProgramListQuery(account, queryCriteria),
    enabled: Boolean(account && companyId),
  });

  const invalidate = () => {
    void appQueryClient.invalidateQueries({
      queryKey: ["job-work", account, companyId, "colour-program"],
    });
  };

  const {
    workerOptions,
    deliveryPartyOptions,
    brokerOptions,
    colorOptions,
    denierOptions,
  } = useMemo(() => {
    const activeParties = parties.filter(
      (party) => party.id !== IN_HOUSE_PARTY_ID,
    );
    return {
      workerOptions: [
        ...activeParties.filter((p) => p.tags.includes("job worker")),
        ...activeParties.filter((p) => !p.tags.includes("job worker")),
      ].map((p) => ({ id: p.id, name: p.name })),
      deliveryPartyOptions: [
        ...activeParties.filter((p) => p.tags.includes("customer")),
        ...activeParties.filter((p) => !p.tags.includes("customer")),
      ].map((p) => ({ id: p.id, name: p.name })),
      brokerOptions: [
        ...activeParties.filter((p) => p.tags.includes("broker")),
        ...activeParties.filter((p) => !p.tags.includes("broker")),
      ].map((p) => ({ id: p.id, name: p.name })),
      colorOptions: (colorsQuery.data?.records ?? [])
        .filter((record) => record.kind === "color")
        .map((c) => ({
          id: c.id,
          name: c.code ? `${c.code} · ${c.name}` : c.name,
        })),
      denierOptions: qualities.map((q) => q.name),
    };
  }, [parties, colorsQuery.data, qualities]);

  const items = useMemo(() => {
    const list = [...(listQuery.data?.items ?? [])];
    const dir = sort.direction === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (sort.key === "pendingKg") {
        return (
          dir * (a.pendingKg - b.pendingKg) ||
          b.date.localeCompare(a.date) ||
          b.createdAt.localeCompare(a.createdAt)
        );
      }
      return (
        dir * a.date.localeCompare(b.date) ||
        b.createdAt.localeCompare(a.createdAt)
      );
    });
    return list;
  }, [listQuery.data?.items, sort]);
  const summary = listQuery.data?.summary;
  const showLoading = useLoadingDelay(
    Boolean(companyId) && !listQuery.data && !listQuery.error,
  );
  const filtered = Boolean(
    search.trim() ||
    statusFilter !== "all" ||
    workerFilter ||
    deliveryFilter ||
    brokerFilter,
  );
  const filters = [
    ...(workerFilter
      ? [
          {
            key: "worker",
            label: `Worker: ${workerOptions.find((w) => w.id === workerFilter)?.name ?? "Selected"}`,
            onRemove: () => setWorkerFilter(""),
          },
        ]
      : []),
    ...(deliveryFilter
      ? [
          {
            key: "delivery",
            label: `Delivery: ${deliveryPartyOptions.find((p) => p.id === deliveryFilter)?.name ?? "Selected"}`,
            onRemove: () => setDeliveryFilter(""),
          },
        ]
      : []),
    ...(brokerFilter
      ? [
          {
            key: "broker",
            label: `Broker: ${brokerOptions.find((b) => b.id === brokerFilter)?.name ?? "Selected"}`,
            onRemove: () => setBrokerFilter(""),
          },
        ]
      : []),
    ...(statusFilter !== "all"
      ? [
          {
            key: "status",
            label: `Status: ${statusFilter === "pending" ? "Pending" : "Delivered"}`,
            onRemove: () => setStatusFilter("all"),
          },
        ]
      : []),
  ];

  const clearAllFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setWorkerFilter("");
    setDeliveryFilter("");
    setBrokerFilter("");
  };

  const openDetail = (entry: ColourProgramEntry, deliver = false) =>
    appendLayer({ kind: "detail", id: entry.id, deliver });

  const actionsFor = (entry: ColourProgramEntry): RegisterAction[] => {
    const list: RegisterAction[] = [];
    if (canManage) {
      list.push({
        label: "Record delivery",
        name: `Record delivery for ${shadeDisplay(entry)} (${entry.id})`,
        icon: Truck,
        onSelect: () => openDetail(entry, true),
      });
    }
    list.push({
      label: "View",
      name: `View colour program ${entry.id}`,
      icon: Palette,
      onSelect: () => openDetail(entry, false),
    });
    return list;
  };

  const renderLayer = (layer: ColourProgramLayer, index: number) => {
    const top = index === layers.length - 1;
    const key =
      layer.kind === "new"
        ? `new:${index}`
        : `detail:${layer.id}:${Boolean(layer.deliver)}:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (layer.kind === "new") {
      if (!companyId) return null;
      return (
        <div key={key} {...layerProps}>
          <NewColourProgramForm
            companyId={companyId}
            workerOptions={workerOptions}
            deliveryPartyOptions={deliveryPartyOptions}
            brokerOptions={brokerOptions}
            colorOptions={colorOptions}
            denierOptions={denierOptions}
            onBack={() => closeLayers(index)}
            onCreated={(created) => {
              invalidate();
              replaceLayers([{ kind: "detail", id: created.id }]);
            }}
          />
        </div>
      );
    }
    const found = items.find((item) => item.id === layer.id);
    if (!found) {
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton width="compact" />
        </div>
      );
    }
    return (
      <div key={key} {...layerProps}>
        <ColourProgramDetails
          key={found.id}
          entry={found}
          canManage={canManage}
          initialDeliver={Boolean(layer.deliver)}
          onBack={() => closeLayers(index)}
          onUpdated={invalidate}
          onDeleted={() => {
            invalidate();
            closeLayers(index);
          }}
        />
      </div>
    );
  };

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
            title="Job work"
            action={
              canManage &&
              companyId && (
                <PagePrimaryAction
                  icon={<Plus aria-hidden />}
                  label="Plan shade"
                  onClick={() => appendLayer({ kind: "new" })}
                />
              )
            }
          />
          <JobWorkTabs active="Colour program" />
          {listQuery.error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void listQuery.refetch()}
                >
                  Try again
                </Button>
              }
            >
              {friendlyError(listQuery.error)}
            </ScreenNotice>
          )}
          {companiesLoaded && !companyId ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Colour program entries belong to a company.
                  </EmptyDescription>
                </EmptyHeader>
                {canWork(user, "masters.manage") && (
                  <EmptyContent>
                    <Button
                      nativeButton={false}
                      render={<Link to="/masters?list=company" />}
                    >
                      Add company
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </RegisterCard>
          ) : showLoading ? (
            <section className="register-section" aria-busy="true">
              <RegisterToolbarSkeleton showFilters />
              <RegisterCard>
                <RegisterRowsSkeleton
                  kind="masters"
                  rows={3}
                  label="Loading colour program"
                />
              </RegisterCard>
            </section>
          ) : (
            companyId && (
              <>
                <MetricStrip
                  className="register-summary"
                  label="Colour program summary"
                  filtered={filtered}
                  metrics={[
                    {
                      label: "Planned",
                      value: summary ? fmtKg(summary.plannedKg) : "0",
                      unit: "kg",
                    },
                    {
                      label: "Delivered",
                      value: summary ? fmtKg(summary.deliveredKg) : "0",
                      unit: "kg",
                    },
                    {
                      label: "Pending",
                      value: summary ? fmtKg(summary.pendingKg) : "0",
                      unit: "kg",
                      detail: summary
                        ? `${summary.pendingCount} pending · ${summary.deliveredCount} complete`
                        : undefined,
                    },
                  ]}
                />
                <section className="register-section">
                  <RegisterToolbar
                    title="Colour program"
                    count={items.length}
                    search={search}
                    onSearchChange={setSearch}
                    searchLabel="Search colour program"
                    placeholder="Search shade, denier, party, broker or worker"
                    sort={sort}
                    sortOptions={SORT_OPTIONS}
                    onSortChange={setSort}
                    filters={filters}
                    onClearFilters={() => {
                      setStatusFilter("all");
                      setWorkerFilter("");
                      setDeliveryFilter("");
                      setBrokerFilter("");
                    }}
                    onClearAll={clearAllFilters}
                  >
                    <div className="grid gap-3">
                      <RegisterFilterField
                        label="Status"
                        value={statusFilter}
                        onChange={(value) =>
                          setStatusFilter(value as ColourProgramQuery["status"])
                        }
                        options={[
                          { value: "all", label: "All entries" },
                          { value: "pending", label: "Pending" },
                          { value: "delivered", label: "Delivered" },
                        ]}
                      />
                      <RegisterFilterField
                        label="Delivery party"
                        value={deliveryFilter || "__all"}
                        onChange={(value) =>
                          setDeliveryFilter(value === "__all" ? "" : value)
                        }
                        options={[
                          { value: "__all", label: "All parties" },
                          ...deliveryPartyOptions.map((item) => ({
                            value: item.id,
                            label: item.name,
                          })),
                        ]}
                      />
                      <RegisterFilterField
                        label="Broker"
                        value={brokerFilter || "__all"}
                        onChange={(value) =>
                          setBrokerFilter(value === "__all" ? "" : value)
                        }
                        options={[
                          { value: "__all", label: "All brokers" },
                          ...brokerOptions.map((item) => ({
                            value: item.id,
                            label: item.name,
                          })),
                        ]}
                      />
                      <RegisterFilterField
                        label="Dyer / Worker"
                        value={workerFilter || "__all"}
                        onChange={(value) =>
                          setWorkerFilter(value === "__all" ? "" : value)
                        }
                        options={[
                          { value: "__all", label: "All workers" },
                          ...workerOptions.map((item) => ({
                            value: item.id,
                            label: item.name,
                          })),
                        ]}
                      />
                    </div>
                  </RegisterToolbar>
                  <RegisterCard>
                    {!items.length && !filtered ? (
                      <Empty className="m-3 border-0 md:m-4">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <Palette aria-hidden />
                          </EmptyMedia>
                          <EmptyTitle>No colour program entries</EmptyTitle>
                          <EmptyDescription>
                            Plan shade quantities on job sends or add entries
                            directly here to track deliveries.
                          </EmptyDescription>
                        </EmptyHeader>
                        {canManage && (
                          <EmptyContent>
                            <Button
                              onClick={() => appendLayer({ kind: "new" })}
                            >
                              Plan shade
                            </Button>
                          </EmptyContent>
                        )}
                      </Empty>
                    ) : !items.length ? (
                      <RegisterNoMatches onClear={clearAllFilters} />
                    ) : phone ? (
                      <ul className="receipt-cards">
                        {items.map((entry) => (
                          <li key={entry.id} className="receipt-card">
                            <RegisterCardHeader
                              quantity={
                                <div className="receipt-weight">
                                  <span className="receipt-weight-value">
                                    {fmtKg(entry.pendingKg)} kg
                                  </span>
                                  <span className="receipt-weight-unit">
                                    pending
                                  </span>
                                  <p className="receipt-weight-stock">
                                    {fmtKg(entry.plannedKg)} −{" "}
                                    {fmtKg(entry.deliveredKg)} kg
                                  </p>
                                </div>
                              }
                            >
                              <button
                                type="button"
                                className="receipt-title text-left"
                                onClick={() => openDetail(entry)}
                              >
                                {shadeDisplay(entry)}
                              </button>
                            </RegisterCardHeader>
                            <RegisterCardFacts
                              facts={[
                                entry.denier ?? "No denier",
                                entry.workerName ?? "No worker",
                                entry.deliveryPartyName ?? "No delivery party",
                                ...(entry.brokerName
                                  ? [`Broker: ${entry.brokerName}`]
                                  : []),
                                fmtDay(entry.date),
                              ]}
                            />
                            <RegisterCardActions status={pendingBadge(entry)}>
                              <RegisterActions
                                record={`${shadeDisplay(entry)} ${entry.id}`}
                                actions={actionsFor(entry)}
                                layout="card"
                              />
                            </RegisterCardActions>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <RegisterTable label="Colour program">
                        <table className="data-table job-table">
                          <thead>
                            <tr>
                              <th scope="col">Quality & Shade</th>
                              <th scope="col">Delivery / Broker</th>
                              <th scope="col">Dyer / Date</th>
                              <th scope="col" className="text-right">
                                Planned kg
                              </th>
                              <th scope="col" className="text-right">
                                Delivered kg
                              </th>
                              <th scope="col" className="text-right">
                                Pending kg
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
                            {items.map((entry) => (
                              <tr key={entry.id}>
                                <td>
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      className="record-link"
                                      onClick={() => openDetail(entry)}
                                    >
                                      {shadeDisplay(entry)}
                                    </button>
                                    <div className="table-secondary">
                                      {entry.denier ?? "Quality not specified"}
                                    </div>
                                    <div className="mt-1">
                                      {pendingBadge(entry)}
                                    </div>
                                  </div>
                                </td>
                                <td>
                                  <div className="min-w-0">
                                    <p className="font-normal text-foreground">
                                      {entry.deliveryPartyName ??
                                        "No delivery party"}
                                    </p>
                                    {entry.brokerName && (
                                      <p className="table-secondary">
                                        Broker: {entry.brokerName}
                                      </p>
                                    )}
                                  </div>
                                </td>
                                <td>
                                  <div className="min-w-0">
                                    <p className="text-foreground">
                                      {entry.workerName ?? "Not assigned"}
                                    </p>
                                    <p className="table-secondary tabular-nums">
                                      {fmtDay(entry.date)}
                                      {entry.sendNumber
                                        ? ` · ${entry.sendNumber}`
                                        : ""}
                                    </p>
                                  </div>
                                </td>
                                <td className="text-right font-medium tabular-nums">
                                  {fmtKg(entry.plannedKg)}
                                </td>
                                <td className="text-right tabular-nums text-muted-foreground">
                                  {fmtKg(entry.deliveredKg)}
                                </td>
                                <td className="text-right font-semibold tabular-nums">
                                  {fmtKg(entry.pendingKg)}
                                </td>
                                <td className="register-col-actions text-right">
                                  <div className="register-row-actions">
                                    <RegisterActions
                                      record={`${shadeDisplay(entry)} ${entry.id}`}
                                      actions={actionsFor(entry)}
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
              </>
            )
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
