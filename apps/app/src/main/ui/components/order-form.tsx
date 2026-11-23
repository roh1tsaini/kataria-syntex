import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  friendlyError,
  OrderCreateSaveController,
  useAuth,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core";
import {
  canWork,
  findDuplicateOrderMatches,
  formatOrderNumber,
  MAX_ORDER_LINES,
  orderInputSchema,
  type MasterRecord,
  type OrderDuplicateMatch,
  type OrderRecord,
  type OrderYarnType,
} from "@kataria-syntex/shared";
import {
  checkDuplicateOrders,
  fetchOrder,
  listMasterRecords,
  saveMasterRecord,
  updateOrder,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { Input } from "@/ui/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/ui/components/ui/select";
import { Textarea } from "@/ui/components/ui/textarea";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { PickerField } from "@/ui/components/ui/picker";
import { WorkPage } from "@/ui/components/work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/job-work.css";

export type OrderFormProps = {
  companyId: string;
  order: OrderRecord | null;
  onBack: () => void;
  onSaved: (order: OrderRecord) => void;
  onReloaded?: (order: OrderRecord) => void;
};
type Line = {
  key: string;
  id?: string;
  denier: string;
  colorId: string | null;
  kg: string;
  cones: string;
  notes: string;
  status: string;
};
const newLine = (): Line => ({
  key: crypto.randomUUID(),
  denier: "",
  colorId: null,
  kg: "",
  cones: "",
  notes: "",
  status: "open",
});
const number = (value: string) => (value.trim() ? Number(value) : null);
export function OrderForm({
  companyId,
  order,
  onBack,
  onSaved,
  onReloaded,
}: OrderFormProps) {
  const user = useAuth((state) => state.user);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const addParty = useMasters((state) => state.addParty);
  const addQuality = useMasters((state) => state.addQuality);
  const acceptRecord = useMasters((state) => state.acceptRecord);
  const [records, setRecords] = useState<MasterRecord[]>([]);
  const [colors, setColors] = useState<MasterRecord[]>([]);
  const [party, setParty] = useState<string | null>(order?.partyId ?? null);
  const [date, setDate] = useState(order?.date ?? todayIso());
  const [due, setDue] = useState(order?.dueDate ?? "");
  const [invalidDate, setInvalidDate] = useState(false);
  const [invalidDue, setInvalidDue] = useState(false);
  const [location, setLocation] = useState<string | null>(
    order?.deliveryLocationId ?? null,
  );
  const [type, setType] = useState<OrderYarnType | "">(order?.orderType ?? "");
  const [reference, setReference] = useState(order?.partyReference ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? order.lines.map((line) => ({
          key: line.id,
          id: line.id,
          denier: line.denier,
          colorId: line.colorId,
          kg: line.targetKg?.toString() ?? "",
          cones: line.targetCones?.toString() ?? "",
          notes: line.notes ?? "",
          status: line.status,
        }))
      : [newLine()],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<OrderDuplicateMatch[]>([]);
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const [currentOrder, setCurrentOrder] = useState(order);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const recordsRef = useRef(records);
  const dateRef = useRef<HTMLInputElement>(null);
  const dueRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<OrderCreateSaveController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const blocked =
    save.status === "uncertain" ||
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "committed" ||
    (save.status === "rejected" &&
      (save.reason === "conflict" || save.reason === "expired"));
  const locked = busy || blocked;
  usePendingSaveGuard(locked);
  useEffect(() => {
    let alive = true;
    void Promise.all([listMasterRecords("party"), listMasterRecords("color")])
      .then(([p, c]) => {
        if (alive) {
          recordsRef.current = p.records;
          setRecords(p.records);
          setColors(c.records);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      });
    return () => {
      alive = false;
      controller.current?.dispose();
    };
  }, []);
  useEffect(() => {
    const sequence = ++request.current;
    setMatches([]);
    if (!party || !/^\d{4}-\d{2}-\d{2}$/.test(date) || invalidDate) return;
    void checkDuplicateOrders({
      companyId,
      partyId: party,
      date,
      exclude: order?.id,
    })
      .then((result) => {
        if (request.current === sequence) setMatches(result);
      })
      .catch(() => {
        if (request.current === sequence) setMatches([]);
      });
  }, [companyId, party, date, invalidDate, order?.id]);
  const selectedParty = records.find(
    (item) => item.kind === "party" && item.id === party,
  );
  const locations =
    selectedParty?.kind === "party" ? selectedParty.locations : [];
  const selectedLocation = locations.find((item) => item.id === location);
  const colorOptions = colors
    .filter((item) => item.kind === "color")
    .sort((a, b) => {
      if (a.kind !== "color" || b.kind !== "color") return 0;
      const rank = (id: string | null) =>
        id === party && id !== null ? 0 : id === null ? 1 : 2;
      return rank(a.partyId) - rank(b.partyId) || a.name.localeCompare(b.name);
    })
    .map((item) => {
      if (item.kind !== "color") return { id: item.id, name: item.name };
      const owner =
        item.partyId && item.partyId !== party
          ? (parties.find((p) => p.id === item.partyId)?.name ?? "Other party")
          : null;
      return {
        id: item.id,
        name: `${item.name}${item.code ? ` · ${item.code}` : ""}${owner ? ` (${owner})` : ""}`,
      };
    });
  const duplicates = findDuplicateOrderMatches(lines, matches);
  const patch = (key: string, change: Partial<Line>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );
  function getController() {
    if (!controller.current)
      controller.current = new OrderCreateSaveController({
        readCurrentContext: () => {
          const auth = useAuth.getState();
          const active = useMasters.getState().activeCompanyId;
          if (
            auth.status !== "authed" ||
            !auth.user ||
            active !== companyId ||
            !canWork(auth.user, "orders.manage")
          )
            return null;
          return {
            userId: auth.user.id,
            companyId,
            permissionVersion: auth.user.permissionVersion,
            role: auth.user.role,
            workRoleVersion: auth.user.workRole?.version ?? 0,
          };
        },
      });
    return controller.current;
  }
  async function run(
    action: (value: OrderCreateSaveController) => Promise<OrderCreateSaveState>,
  ) {
    const instance = getController();
    const promise = action(instance);
    setSave(instance.getState());
    const result = await promise;
    if (controller.current !== instance) return;
    setSave(result);
    if (result.status === "committed") onSaved(result.order);
  }
  function submit() {
    if (locked || revisionConflict) return;
    const parsed = orderInputSchema.safeParse({
      date,
      dueDate: due || null,
      partyId: party ?? "",
      orderType: type || null,
      deliveryLocationId: location,
      partyReference: reference,
      notes,
      lines: lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        denier: line.denier,
        colorId: line.colorId,
        targetKg: number(line.kg),
        targetCones: number(line.cones),
        notes: line.notes,
      })),
    });
    const next: Record<string, string> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        next[issue.path.join(".")] = issue.message;
    if (invalidDate) next.date = "Choose a valid order date.";
    if (invalidDue) next.dueDate = "Choose a valid delivery date.";
    setErrors(next);
    setError(null);
    if (!parsed.success || Object.keys(next).length) {
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return;
    }
    if (order) {
      setBusy(true);
      void updateOrder(order.id, {
        ...parsed.data,
        revision: currentOrder?.revision ?? order.revision,
      })
        .then(onSaved)
        .catch((cause: unknown) => {
          if (
            cause instanceof ApiError &&
            cause.code === "order_revision_conflict"
          )
            setRevisionConflict(true);
          else setError(friendlyError(cause));
        })
        .finally(() => setBusy(false));
    } else void run((instance) => instance.submit(parsed.data));
  }
  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    path: string,
    maxLength?: number,
  ) => (
    <label className="grid gap-2">
      {label}
      <Input
        value={value}
        maxLength={maxLength}
        aria-invalid={Boolean(errors[path])}
        onChange={(event) => change(event.target.value)}
      />
      {errors[path] && (
        <span className="text-destructive text-sm">{errors[path]}</span>
      )}
    </label>
  );
  return (
    <WorkPage
      id="order-form"
      width="standard"
      title={order ? `Edit ${formatOrderNumber(order.number)}` : "New order"}
      onBack={() => {
        if (!locked) onBack();
      }}
      backDisabled={locked}
    >
      <form
        id="order-form-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={locked} className="min-w-0">
          <div ref={root} className="work-page-form">
            {revisionConflict && (
              <ScreenNotice
                tone="error"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (!order) return;
                      setBusy(true);
                      void fetchOrder(companyId, order.id)
                        .then((latest) => {
                          setCurrentOrder(latest);
                          onReloaded?.(latest);
                          setParty(latest.partyId);
                          setDate(latest.date);
                          setDue(latest.dueDate ?? "");
                          setLocation(latest.deliveryLocationId);
                          setType(latest.orderType ?? "");
                          setReference(latest.partyReference ?? "");
                          setNotes(latest.notes ?? "");
                          setLines(
                            latest.lines.map((line) => ({
                              key: line.id,
                              id: line.id,
                              denier: line.denier,
                              colorId: line.colorId,
                              kg: line.targetKg?.toString() ?? "",
                              cones: line.targetCones?.toString() ?? "",
                              notes: line.notes ?? "",
                              status: line.status,
                            })),
                          );
                          setErrors({});
                          setError(null);
                          setInvalidDate(false);
                          setInvalidDue(false);
                          setRevisionConflict(false);
                        })
                        .catch((cause: unknown) =>
                          setError(friendlyError(cause)),
                        )
                        .finally(() => setBusy(false));
                    }}
                  >
                    Reload order
                  </Button>
                }
              >
                This order changed elsewhere. Reload it before saving again.
                Your unsaved changes will be replaced.
              </ScreenNotice>
            )}
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            {(save.status === "uncertain" || save.status === "rejected") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="job-field-grid">
              <PickerField
                label="Party"
                value={party}
                options={parties}
                error={errors.partyId}
                onChange={(id) => {
                  setParty(id);
                  const record = recordsRef.current.find(
                    (item) => item.kind === "party" && item.id === id,
                  );
                  setLocation(
                    record?.kind === "party"
                      ? (record.locations.find((item) => item.isDefault)?.id ??
                          null)
                      : null,
                  );
                }}
                addLabel="Add party"
                onAdd={
                  canWork(user, "masters.manage")
                    ? async (name) => {
                        const created = await addParty(name, "customer");
                        const result = await listMasterRecords("party");
                        recordsRef.current = result.records;
                        setRecords(result.records);
                        return created.id;
                      }
                    : undefined
                }
              />
              <div>
                <DateField
                  key={`date:${currentOrder?.revision ?? "new"}`}
                  inputRef={dateRef}
                  label="Order date"
                  value={date}
                  onChange={(value) => {
                    setDate(value);
                    setErrors((current) => ({
                      ...current,
                      date: "",
                      dueDate: "",
                    }));
                  }}
                  error={errors.date}
                  onInvalidChange={setInvalidDate}
                />
              </div>
              <div>
                <DateField
                  key={`due:${currentOrder?.revision ?? "new"}`}
                  inputRef={dueRef}
                  label="Due / Delivery date (optional)"
                  value={due}
                  onChange={(value) => {
                    setDue(value);
                    setErrors((current) => ({ ...current, dueDate: "" }));
                  }}
                  optional
                  error={errors.dueDate}
                  onInvalidChange={setInvalidDue}
                />
              </div>
            </div>
            <h3 className="form-section-title">Order lines</h3>
            {lines.map((line, index) => (
              <section className="job-batch" key={line.key}>
                <div className="flex justify-between gap-2">
                  <h3 className="form-section-title">
                    Item {index + 1}
                    {line.status !== "open"
                      ? ` · ${line.status.replace("_", " ")}`
                      : ""}
                  </h3>
                  {lines.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setLines((current) =>
                          current.filter((item) => item.key !== line.key),
                        )
                      }
                    >
                      Remove item {index + 1}
                    </Button>
                  )}
                </div>
                <div className="job-field-grid">
                  <PickerField
                    label="Denier / quality"
                    value={line.denier || null}
                    options={qualities.map((item) => ({
                      id: item.name,
                      name: item.name,
                    }))}
                    error={errors[`lines.${index}.denier`]}
                    onChange={(denier) =>
                      patch(line.key, { denier: denier ?? "" })
                    }
                    addLabel="Add quality"
                    onAdd={
                      canWork(user, "masters.manage")
                        ? async (name) => (await addQuality(name)).name
                        : undefined
                    }
                  />
                  <PickerField
                    label="Color (optional)"
                    value={line.colorId}
                    options={colorOptions}
                    placeholder="Undyed / Raw (optional)"
                    optional
                    clearLabel="Undyed / Raw"
                    onChange={(colorId) => patch(line.key, { colorId })}
                    addLabel="Add color"
                    onAdd={
                      canWork(user, "masters.manage")
                        ? async (name) => {
                            const result = await saveMasterRecord({
                              kind: "color",
                              name,
                              code: "",
                              partyId: party,
                              notes: "",
                              isDark: false,
                              recipes: [],
                            });
                            acceptRecord(result.record);
                            setColors((current) => [...current, result.record]);
                            return result.record.id;
                          }
                        : undefined
                    }
                  />
                  {field(
                    "Target kg (approx.)",
                    line.kg,
                    (kg) => patch(line.key, { kg }),
                    `lines.${index}.targetKg`,
                  )}
                  {field(
                    "Target cones",
                    line.cones,
                    (cones) => patch(line.key, { cones }),
                    `lines.${index}.targetCones`,
                  )}
                  {field(
                    "Line note (optional)",
                    line.notes,
                    (value) => patch(line.key, { notes: value }),
                    `lines.${index}.notes`,
                    500,
                  )}
                </div>
              </section>
            ))}
            <Button
              variant="outline"
              className="self-start"
              disabled={lines.length >= MAX_ORDER_LINES}
              onClick={() => setLines((current) => [...current, newLine()])}
            >
              Add line
            </Button>
            {duplicates.length > 0 && (
              <ScreenNotice tone="info">
                Possible duplicate:{" "}
                {duplicates
                  .map(
                    (match) =>
                      `${formatOrderNumber(match.orderNumber)} · ${match.denier} · ${match.colorName || "Undyed / Raw"}`,
                  )
                  .join(", ")}
                . You can still save.
              </ScreenNotice>
            )}
            <h3 className="form-section-title">Optional context</h3>
            <div className="job-field-grid">
              <div className="grid gap-2">
                <label id="order-type-label" htmlFor="order-type">
                  Order type
                </label>
                <Select
                  value={type || "unspecified"}
                  onValueChange={(value) => {
                    if (value === "unspecified") setType("");
                    else if (value === "own_yarn" || value === "party_yarn")
                      setType(value);
                  }}
                  sheetTitle="Order type"
                >
                  <SelectTrigger
                    aria-labelledby="order-type-label"
                    layout="field"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unspecified">Not specified</SelectItem>
                    <SelectItem value="own_yarn">Our yarn</SelectItem>
                    <SelectItem value="party_yarn">
                      Party&apos;s yarn
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {locations.length > 0 && (
                <div>
                  <PickerField
                    label="Delivery location"
                    value={location}
                    options={locations}
                    placeholder="None"
                    optional
                    onChange={setLocation}
                  />
                  {selectedLocation && (
                    <p className="text-sm text-muted-foreground">
                      {selectedLocation.address}
                    </p>
                  )}
                </div>
              )}
              {field(
                "Party reference / PO",
                reference,
                setReference,
                "partyReference",
                60,
              )}
              <label className="grid gap-2">
                Notes
                <Textarea
                  value={notes}
                  maxLength={1000}
                  aria-invalid={Boolean(errors.notes)}
                  onChange={(event) => setNotes(event.target.value)}
                />
                {errors.notes}
              </label>
            </div>
          </div>
        </fieldset>
      </form>
      <div className="work-page-actions">
        {blocked &&
        save.status !== "saving" &&
        save.status !== "checking" &&
        save.status !== "committed" ? (
          <>
            <Button
              variant="outline"
              onClick={() => void run((instance) => instance.checkStatus())}
            >
              Check save status
            </Button>
            <Button
              variant="outline"
              disabled={
                save.status === "rejected" ||
                (save.status === "uncertain" && Boolean(save.retryBlocked))
              }
              onClick={() => void run((instance) => instance.retryOriginal())}
            >
              Retry original save
            </Button>
            {(save.status === "rejected" ||
              (save.status === "uncertain" && save.retryBlocked)) && (
              <p>
                Retry is unavailable because the save reference conflicted or
                expired. Check its status.
              </p>
            )}
          </>
        ) : (
          !blocked && (
            <LoadingButton
              type="submit"
              form="order-form-fields"
              loading={busy}
              disabled={revisionConflict}
            >
              {order ? "Save changes" : "Save order"}
            </LoadingButton>
          )
        )}
      </div>
    </WorkPage>
  );
}
