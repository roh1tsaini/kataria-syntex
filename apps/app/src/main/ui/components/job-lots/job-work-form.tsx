/**
 * Job work challan form: new, saved or a draft, from ticked orders (one challan
 * for each job worker, "1 of 2"), and rejects sent for re-dyeing.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import {
  jobWorkFieldsSchema,
  type JobWorkLotStateRecord,
  type JobWorkRecord,
} from "@kataria-syntex/shared/job-work-flow";
import type { ChallanDraftRecord } from "@kataria-syntex/shared/challan";
import {
  MAX_JOB_WORK_LOTS,
  isEmptyChallan,
} from "@kataria-syntex/shared/challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  listJobWorkRejects,
  readJobWorkRecord,
  saveJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import {
  invalidateFlowQueries,
  loadOrderRowsByIds,
  nextJobWorkNumbersQuery,
} from "@/lib/job-work-flow-queries";
import {
  rememberChallanType,
  useChallanTypeChoices,
} from "@/lib/challan-types";
import { useTareOptions } from "@/lib/tare-options";
import { LotCards } from "@/ui/components/box-table-parts";
import { useChallanSetup } from "@/ui/components/challan-settings-form";
import {
  ChallanFormActions,
  ChallanHead,
  UnconfirmedSave,
  headErrors,
  type HeadErrors,
} from "@/ui/components/challan-form-parts";
import { ChallanFoot } from "@/ui/components/challan-summary";
import { NO_CHALLAN } from "@/ui/components/challan-type-field";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { TareBar, boxLabel } from "@/ui/components/tare-controls";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { Textarea } from "@/ui/components/ui/textarea";
import { FormLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import {
  boxNumbers,
  groupNumbers,
  useBoxGroups,
} from "@/ui/hooks/use-box-groups";
import { printSaved } from "@/ui/hooks/use-print-choice";
import { useChallanNumber } from "@/ui/hooks/use-challan-number";
import { useCleanLeave } from "@/ui/hooks/use-clean-leave";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useDraftSave } from "@/ui/hooks/use-draft-save";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { colorNameOf, useEntryMasters } from "@/ui/hooks/use-entry-masters";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOpenedRecord } from "@/ui/hooks/use-opened-record";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { usePartyAddress } from "@/ui/hooks/use-party-address";
import type { RedyeSelection } from "@/ui/lib/challan-handoff";
import { challanIssueTexts } from "@/ui/lib/challan-issues";
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  computeBoxMetrics,
  sumBoxMetrics,
  weightToSave,
} from "@/ui/lib/weight-field";
import {
  JobWorkLotCard,
  blankLot,
  lotsByWorker,
  lotsOfRejects,
  savedLot,
  type WorkerLots,
} from "./job-work-lots";
import { jobWorkName } from "./job-work-format";
import "@/ui/styles/job-work.css";
import "./job-lots.css";

const FORM_ID = "job-work-form-fields";

type JobWorkFormProps = {
  companyId: string;
  /** The saved record being edited. */
  initialRecord?: JobWorkRecord | null;
  lotStates?: readonly JobWorkLotStateRecord[];
  /** The draft being continued. */
  draft?: ChallanDraftRecord | null;
  orderRowIds?: readonly string[];
  redyeSelections?: readonly RedyeSelection[];
  /** The challan type a new form starts with. */
  typeId?: string | null;
  onBack: () => void;
  onSaved: (savedId?: string, savedTypeId?: string) => void;
  onPrintSaved?: (recordId: string) => void;
  /** Another type can need another form. Without this, only job work types show. */
  onSwitchType?: (typeId: string) => void;
};

export function JobWorkForm(props: JobWorkFormProps) {
  const { opened, setTouched } = useOpenedRecord(props.initialRecord ?? null);
  return (
    <JobWorkFields
      key={opened?.revision}
      {...props}
      initialRecord={opened}
      onTouched={setTouched}
    />
  );
}

function JobWorkFields({
  companyId,
  initialRecord = null,
  lotStates = [],
  draft = null,
  orderRowIds = [],
  redyeSelections = [],
  typeId: startTypeId = null,
  onBack,
  onSaved,
  onPrintSaved,
  onSwitchType,
  onTouched,
}: JobWorkFormProps & { onTouched: (touched: boolean) => void }) {
  const phone = useFormFactor();
  const formRef = useRef<HTMLFormElement>(null);
  const operation = useOperationSave("job_work");
  const { save, locked, recovery } = operation;
  const drafting = useDraftSave(companyId, draft);
  const busy = locked || drafting.saving;

  const saved = draft ?? initialRecord;
  const [date, setDate] = useState(saved?.date || todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [remarks, setRemarks] = useState(saved?.remarks ?? "");
  const [reason, setReason] = useState("");
  const [makeChallan, setMakeChallan] = useState(saved?.makeChallan ?? true);
  const [typeId, setTypeId] = useState(saved ? saved.typeId : startTypeId);
  const [errors, setErrors] = useState<HeadErrors>({});

  const yarn = useBoxGroups(
    formRef,
    () =>
      saved?.lots.length
        ? saved.lots.map((lot) => {
            const state = lotStates.find((entry) => entry.id === lot.id);
            return savedLot(
              lot,
              Boolean(state?.hasReturn || state?.redyedFromCones),
            );
          })
        : [blankLot()],
    blankLot,
    saved?.tareItems ?? [],
  );
  const { groups: lots, setGroups: setLots, tareItems, edits } = yarn;

  const masters = useEntryMasters({
    parties: saved?.jobWorkerId
      ? [{ id: saved.jobWorkerId, name: saved.jobWorkerName || "Job worker" }]
      : [],
    colors: lots.flatMap(({ colorId, colorLabel }) =>
      colorId ? [{ id: colorId, name: colorLabel }] : [],
    ),
  });
  const { account } = masters;
  const [savedAddress] = useState(
    () =>
      saved && {
        partyId: saved.jobWorkerId,
        addressId: saved.deliveryLocationId,
        address: saved.deliveryLocationLabel,
      },
  );
  const address = usePartyAddress(
    masters.partyRecords,
    masters.partiesReady,
    savedAddress,
  );
  const { partyId: jobWorkerId } = address;
  const tareOptions = useTareOptions();

  const { query: typeChoices, types: allTypes } = useChallanTypeChoices(
    companyId,
    date,
  );
  const types = useMemo(
    () =>
      onSwitchType
        ? allTypes
        : allTypes.filter((type) => type.challanType === "job_work"),
    [allTypes, onSwitchType],
  );
  const chosenType = types.find((type) => type.id === typeId) ?? null;
  const { whenReady, setupDialog } = useChallanSetup(companyId, types);
  const nextNumbers = useQuery({
    ...nextJobWorkNumbersQuery(account, companyId),
    enabled: Boolean(account && companyId),
  }).data;

  // What the form was opened with: ticked orders, or rejects to send again.
  const fromOrders = !saved && orderRowIds.length > 0;
  const fromRejects = !saved && !fromOrders && redyeSelections.length > 0;
  const [loading, setLoading] = useState(fromOrders || fromRejects);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [queue, setQueue] = useState<WorkerLots[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [baseline, setBaseline] = useState<unknown[] | null>(null);

  /** Starts the challan of one job worker. */
  const openWorker = (worker: WorkerLots) => {
    address.choose(worker.jobWorkerId);
    yarn.changeTareItems([]);
    setLots(worker.lots);
    setRemarks("");
    setErrors({});
    setBaseline(null);
  };
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (
      fromOrders
        ? loadOrderRowsByIds(companyId, orderRowIds, signal).then(lotsByWorker)
        : listJobWorkRejects(companyId, signal).then(({ rejects }) =>
            lotsOfRejects(redyeSelections, rejects),
          )
    )
      .then((workers) => {
        if (signal.aborted) return;
        const [first] = workers;
        if (!first) {
          setLoadError(
            fromOrders
              ? "No matching orders were found."
              : "These rejected cones are no longer available.",
          );
          return;
        }
        setQueue(workers);
        openWorker(first);
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setLoadError(friendlyError(error, "Could not load the yarn."));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each try
  }, [attempt]);

  const savedNo = initialRecord?.challanNo ?? null;
  const saveLatest = useRef<(print: boolean) => void>(() => {});
  const number = useChallanNumber({
    companyId,
    // A draft has no number until it is saved as a challan.
    type: draft || !makeChallan || !chosenType?.ready ? null : chosenType,
    typeKey: makeChallan ? typeId : NO_CHALLAN,
    date,
    saved: initialRecord,
    disabled: busy,
    onResume: (print) => saveLatest.current(print),
  });

  const snapshot = [
    date,
    address.chosen,
    remarks,
    makeChallan,
    typeId,
    lots,
    tareItems,
    reason,
    number.typed,
  ];
  if (baseline === null && !loading) setBaseline(snapshot);
  // An empty new challan or draft has nothing to lose, so it just closes.
  const nothingEntered =
    !initialRecord && isEmptyChallan({ jobWorkerId, remarks, tareItems, lots });
  const dirty =
    baseline !== null && !nothingEntered && isSnapshotDirty(baseline, snapshot);
  const touched = dirty || busy;
  useEffect(() => onTouched(touched), [onTouched, touched]);
  const leave = useCleanLeave(touched, () => setBaseline(snapshot));
  const { requestBack, confirmLeave, dialog } = useDiscardGuard(dirty, () =>
    leave(onBack),
  );

  const chooseType = (next: string) => {
    const picked = types.find((type) => type.id === next);
    if (picked && picked.challanType !== "job_work") {
      confirmLeave(() =>
        whenReady(picked, () => leave(() => onSwitchType?.(next))),
      );
      return;
    }
    const choose = () => {
      setMakeChallan(next !== NO_CHALLAN);
      if (next !== NO_CHALLAN) setTypeId(next);
      setErrors((current) => ({ ...current, type: undefined }));
    };
    if (picked) whenReady(picked, choose);
    else choose();
  };

  /** Goes on to the next job worker of the orders; false after the last. */
  const openNextWorker = (done: string): boolean => {
    const next = queue[queueIndex + 1];
    if (!next) return false;
    toast.success(`${done} ${queueIndex + 1} of ${queue.length}`, {
      description: "Now the next job worker.",
    });
    setQueueIndex(queueIndex + 1);
    openWorker(next);
    number.reset();
    return true;
  };

  /** The record as it is sent, as a draft or to be saved. */
  const fields = () => ({
    companyId,
    date,
    jobWorkerId,
    jobWorkerName: masters.partyName(jobWorkerId),
    deliveryLocationId: address.addressId,
    deliveryLocationLabel: address.address,
    remarks: remarks.trim(),
    makeChallan,
    typeId: makeChallan ? typeId : null,
    tareItems,
    lots: lots.map(({ locked: _form, ...lot }) => ({
      ...lot,
      colorLabel:
        colorNameOf(masters.yarn.colorOptions, lot.colorId) ||
        (lot.colorId ? lot.colorLabel : ""),
    })),
  });

  const saveDraft = () =>
    drafting.save(
      {
        ...fields(),
        challanType: "job_work",
        typeName: makeChallan ? (chosenType?.name ?? "") : "",
        rows: [],
      },
      (made) => {
        if (!openNextWorker("Draft saved for")) leave(() => onSaved(made.id));
      },
    );

  const handleSubmit = (wantsPrint: boolean) => {
    if (busy || number.holdSave(wantsPrint)) return;
    const print = wantsPrint && makeChallan;
    const head = headErrors({
      needsType: makeChallan && !savedNo && !chosenType,
      date,
      invalidDate,
      partyId: jobWorkerId,
      party: "Job worker",
    });
    setErrors(head);
    if (
      notifyFormErrors([
        ...Object.values(head),
        ...yarn.check(lots, "optional"),
      ])
    ) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const sent = fields();
    const parsed = jobWorkFieldsSchema.safeParse({
      ...sent,
      lots: sent.lots.map((lot) => ({
        ...lot,
        boxes: lot.boxes.map((box) => ({
          ...box,
          grossKg: weightToSave(box.grossKg),
          packingTareKg: weightToSave(box.packingTareKg),
        })),
      })),
    });
    if (!parsed.success) {
      notifyFormErrors(challanIssueTexts(parsed.error.issues));
      return;
    }
    if (makeChallan && chosenType && !chosenType.ready && !savedNo) {
      whenReady(chosenType, () => saveLatest.current(wantsPrint));
      return;
    }
    let savedId = "";
    save(
      {
        revision: initialRecord?.revision ?? null,
        reason: reason.trim(),
        ...(number.typed ? { typedNumber: number.typed } : {}),
        ...(draft ? { draftId: draft.id } : {}),
        fields: parsed.data,
      },
      async (body, reference) => {
        const written = await saveJobWorkRecord(
          body,
          initialRecord?.id ?? null,
          reference,
        );
        savedId = written.id;
        return written;
      },
      () => {
        void invalidateFlowQueries(companyId);
        if (makeChallan && chosenType)
          rememberChallanType(companyId, chosenType.id);
        if (print && onPrintSaved) onPrintSaved(savedId);
        else if (print)
          void readJobWorkRecord(companyId, savedId)
            .then((detail) =>
              printSaved({ kind: "job_work", ...detail.record }),
            )
            .catch((error: unknown) => {
              toast.error("Saved, but not printed", {
                description: friendlyError(error),
              });
            });
        if (openNextWorker("Saved")) return;
        toast.success(
          initialRecord
            ? "Job work updated"
            : makeChallan
              ? "Challan saved"
              : "Job work saved",
          initialRecord || makeChallan
            ? {}
            : { description: "No challan was made." },
        );
        leave(() =>
          onSaved(savedId, makeChallan ? (typeId ?? undefined) : undefined),
        );
      },
      number.refused,
    );
  };
  useLayoutEffect(() => {
    saveLatest.current = handleSubmit;
  });
  useEnterToNext(formRef);

  const remarksId = useId();
  const reasonId = useId();
  const title = draft
    ? "Edit job work draft"
    : savedNo
      ? "Edit"
      : initialRecord
        ? `Edit ${jobWorkName(initialRecord)}`
        : fromRejects
          ? "Send for re-dyeing"
          : "New challan";
  const titleNumber = draft
    ? undefined
    : makeChallan
      ? number.heading
      : title === "New challan"
        ? { text: "No number" }
        : undefined;

  const waitingForType = Boolean(
    draft && makeChallan && typeId && !chosenType && typeChoices.isPending,
  );
  if (loading || waitingForType)
    return (
      <FormLayerSkeleton
        form="jobWork"
        noChallan={!makeChallan}
        title={title}
        number={titleNumber?.text}
        filled={loading}
        record={saved ?? undefined}
        onBack={requestBack}
      />
    );
  if (loadError)
    return (
      <WorkPage id="job-work-form" width="wide" title={title} onBack={onBack}>
        <ScreenNotice
          tone="error"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoadError(null);
                setLoading(true);
                setAttempt((current) => current + 1);
              }}
            >
              Try again
            </Button>
          }
        >
          {loadError}
        </ScreenNotice>
      </WorkPage>
    );

  const numbers = groupNumbers(lots, nextNumbers?.lot, nextNumbers?.jobBox);
  const cards = lots.map((lot, index) => (
    <JobWorkLotCard
      key={lot.key}
      account={account}
      companyId={companyId}
      workerId={jobWorkerId}
      group={lot}
      index={index}
      removable={lots.length > 1}
      phone={phone}
      disabled={busy}
      options={masters.yarn}
      tareItems={tareItems}
      errors={yarn.errors}
      autoLot={numbers[index].lot}
      firstBox={numbers[index].box}
      firstRow={numbers[index].row}
      edits={edits}
    />
  ));
  return (
    <WorkPage
      id="job-work-form"
      width="wide"
      title={title}
      number={titleNumber}
      name={
        savedNo
          ? number.heading.text
          : initialRecord
            ? jobWorkName(initialRecord)
            : undefined
      }
      onBack={requestBack}
      backDisabled={busy}
      actionsClassName="form-page-actions"
      actions={
        <ChallanFormActions
          formId={FORM_ID}
          operation={operation}
          draftSaving={drafting.saving}
          saveLabel={
            initialRecord
              ? "Save changes"
              : makeChallan
                ? "Save challan"
                : "Save"
          }
          onDraft={initialRecord ? undefined : saveDraft}
          onPrint={makeChallan ? () => handleSubmit(true) : undefined}
        />
      }
    >
      {number.dialog}
      {dialog}
      {setupDialog}
      {recovery && <UnconfirmedSave message={recovery.message} />}
      {queue.length > 1 && (
        <div className="jw-queue-banner" role="status">
          <span>
            <strong>
              {queueIndex + 1} of {queue.length}
            </strong>{" "}
            · {queue[queueIndex]?.jobWorkerName || "Choose job worker"}
          </span>
          <span className="text-muted-foreground">
            One challan per job worker
          </span>
        </div>
      )}
      <form
        ref={formRef}
        id={FORM_ID}
        className="work-page-form"
        noValidate
        inert={busy}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit(false);
        }}
      >
        <ChallanHead
          type={{
            types,
            value: makeChallan ? typeId : NO_CHALLAN,
            saved:
              savedNo && initialRecord?.typeId
                ? { id: initialRecord.typeId, name: initialRecord.typeName }
                : null,
            allowNone: true,
            onChange: chooseType,
          }}
          date={date}
          onDate={(next) => {
            setDate(next);
            setErrors((current) => ({ ...current, date: undefined }));
          }}
          onInvalidDate={setInvalidDate}
          party="Job worker"
          partyOptions={masters.partyOptions}
          partiesPending={masters.partiesPending}
          address={address}
          onParty={(next) => {
            if (next === jobWorkerId) return;
            address.choose(next);
            setErrors((current) => ({ ...current, party: undefined }));
          }}
          errors={errors}
        />
        <div className="job-section">
          <TareBar
            title="Yarn"
            options={tareOptions}
            items={tareItems}
            rows={lots.flatMap((lot, index) => {
              const auto = boxNumbers(lot.boxes, numbers[index].box);
              return lot.boxes.map((box, at) => ({
                key: box.key,
                label: boxLabel(box.boxNo, auto[at], lot.denier),
                skipTareIds: box.skipTareIds,
              }));
            })}
            disabled={busy}
            onChangeItems={yarn.changeTareItems}
            onSkip={edits.skipTare}
          />
          {phone ? (
            <div className="dc-groups">{cards}</div>
          ) : (
            <LotCards label="Lots and boxes">{cards}</LotCards>
          )}
          <div className="dc-groups-toolbar">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || lots.length >= MAX_JOB_WORK_LOTS}
              onClick={() => yarn.addGroup()}
            >
              <Plus aria-hidden />
              Add lot
            </Button>
          </div>
        </div>
        <ChallanFoot
          totals={sumBoxMetrics(
            lots.flatMap((lot) =>
              lot.boxes.map((box) => computeBoxMetrics(box, tareItems)),
            ),
          )}
        >
          <Field>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={3}
              maxLength={1000}
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
            />
          </Field>
          {initialRecord && (
            <Field>
              <FieldLabel htmlFor={reasonId}>Reason for changes</FieldLabel>
              <Input
                id={reasonId}
                value={reason}
                enterKeyHint="done"
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
          )}
        </ChallanFoot>
      </form>
    </WorkPage>
  );
}
