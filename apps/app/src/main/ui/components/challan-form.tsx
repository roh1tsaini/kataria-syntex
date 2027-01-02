import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { isEmptyChallan } from "@kataria-syntex/shared/challan-core";
import type {
  ChallanTypeSetting,
  DispatchChallanType,
} from "@kataria-syntex/shared/challan-core";
import {
  challanFieldsSchema,
  type ChallanDraftRecord,
} from "@kataria-syntex/shared/challan";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { saveOperationEntry } from "@kataria-syntex/app-core/operation-registers";
import {
  blankDeliveryGroup,
  fetchPartyOrderRows,
  groupFromOrderRow,
  groupsFromSavedRows,
  isBlankGroup,
  returnedLotsOf,
} from "@/lib/delivery-yarn";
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
import type { ChallanDraft, ChallanItemDraft } from "@/store/draft-workspaces";
import { LotCards } from "@/ui/components/box-table-parts";
import {
  DeliveryGroupCard,
  ReadyOrderRowsPicker,
  finishesOrder,
  isOrderRowReady,
} from "@/ui/components/challan-delivery-groups";
import { reopenCountForEdit, reopenWarningText } from "@/ui/lib/challan-words";
import {
  ChallanFormActions,
  ChallanHead,
  UnconfirmedSave,
  headErrors,
  type HeadErrors,
} from "@/ui/components/challan-form-parts";
import {
  ChallanFoot,
  EMPTY_CHALLAN_TOTALS,
} from "@/ui/components/challan-summary";
import { useChallanSetup } from "@/ui/components/challan-settings-form";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  CustomChallanItems,
  blankItem,
  checkItems,
  customTotals,
  type ItemErrorsByKey,
} from "@/ui/components/custom-challan-items";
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
  withPackOf,
} from "@/ui/hooks/use-box-groups";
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
import { challanIssueTexts } from "@/ui/lib/challan-issues";
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  computeBoxMetrics,
  patchTareSkips,
  sumBoxMetrics,
  weightToSave,
} from "@/ui/lib/weight-field";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

const FORM_ID = "challan-form-fields";

const phoneAtMount = () => window.matchMedia("(width < 768px)").matches;

/** A PC starts with one row to type in; a phone adds items from its sheet. */
const firstItems = () => (phoneAtMount() ? [] : [blankItem()]);

type ChallanFormProps = {
  companyId: string;
  /** The saved challan being edited. */
  initialDraft: ChallanDraft | null;
  /** The draft being continued. */
  draft?: ChallanDraftRecord | null;
  /** The type a new challan starts with. */
  startType?: ChallanTypeSetting | null;
  /** Order line ids passed via `/challans?task=new&rows=<ids>`. */
  prefillRowIds?: readonly string[] | null;
  onBack: () => void;
  onSaved: (savedTypeId?: string) => void;
  onPrintSaved?: (id: string) => void;
  /** Another type can need another form. Without this, job work types stay out. */
  onSwitchType?: (typeId: string) => void;
};

/** The form of a Delivery Challan or a custom one: new, saved or a draft. */
export function ChallanForm(props: ChallanFormProps) {
  const { opened, setTouched } = useOpenedRecord(props.initialDraft);
  return (
    <ChallanFields
      key={opened?.revision}
      {...props}
      initialDraft={opened}
      onTouched={setTouched}
    />
  );
}

function ChallanFields({
  companyId,
  initialDraft,
  draft = null,
  startType = null,
  prefillRowIds = null,
  onBack,
  onSaved,
  onPrintSaved,
  onSwitchType,
  onTouched,
}: ChallanFormProps & { onTouched: (touched: boolean) => void }) {
  const phone = useFormFactor();
  const formRef = useRef<HTMLFormElement>(null);
  const operation = useOperationSave("challan");
  const { save, locked, recovery } = operation;
  const drafting = useDraftSave(companyId, draft);
  const busy = locked || drafting.saving;
  const { confirm, dialog: confirmDialog } = useConfirm();

  const saved = draft ?? initialDraft;
  const [challanType, setChallanType] = useState<DispatchChallanType>(
    (saved ?? startType)?.challanType === "custom" ? "custom" : "delivery",
  );
  const delivery = challanType === "delivery";
  const [typeId, setTypeId] = useState(
    saved ? saved.typeId : (startType?.id ?? null),
  );
  const [date, setDate] = useState(saved ? saved.date : todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [remarks, setRemarks] = useState(saved?.remarks ?? "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<HeadErrors>({});

  const yarn = useBoxGroups(
    formRef,
    () =>
      groupsFromSavedRows(
        saved?.rows ?? [],
        saved?.tareItems ?? [],
        draft ? null : (initialDraft?.finishOrderIds ?? null),
      ),
    blankDeliveryGroup,
    saved?.tareItems ?? [],
  );
  const { groups, setGroups, tareItems, edits } = yarn;
  const [items, setItems] = useState<ChallanItemDraft[]>(() =>
    saved?.challanType === "custom" && saved.rows.length
      ? saved.rows.map((row) => ({
          ...row,
          key: row.key || randomId(),
          orderId: null,
          lotId: null,
        }))
      : firstItems(),
  );
  const [itemErrors, setItemErrors] = useState<ItemErrorsByKey>({});
  const [itemsMissing, setItemsMissing] = useState(false);
  const [itemEdits] = useState(() => {
    const settle = (key: string) =>
      setItemErrors(({ [key]: _fixed, ...rest }) => rest);
    return {
      onPatch: (key: string, change: Partial<ChallanItemDraft>) => {
        setItems((current) =>
          current.map((item) =>
            item.key === key ? { ...item, ...change } : item,
          ),
        );
        settle(key);
      },
      onSave: (item: ChallanItemDraft) => {
        setItems((current) =>
          current.some(({ key }) => key === item.key)
            ? current.map((entry) => (entry.key === item.key ? item : entry))
            : [...current, item],
        );
        settle(item.key);
        setItemsMissing(false);
      },
      onRemove: (key: string) => {
        setItems((current) => current.filter((item) => item.key !== key));
        settle(key);
      },
    };
  });

  const masters = useEntryMasters({
    parties: saved?.partyId
      ? [{ id: saved.partyId, name: saved.partyName || "Party" }]
      : [],
    colors: [...groups, ...items].flatMap(({ colorId, colorLabel }) =>
      colorId ? [{ id: colorId, name: colorLabel }] : [],
    ),
  });
  const { account } = masters;
  const [savedAddress] = useState(
    () =>
      saved && {
        partyId: saved.partyId,
        addressId: saved.deliveryLocationId,
        address: saved.deliveryLocationLabel,
      },
  );
  const address = usePartyAddress(
    masters.partyRecords,
    masters.partiesReady,
    savedAddress,
  );
  const { partyId } = address;
  const partyName = masters.partyName(partyId);
  const tareOptions = useTareOptions();

  const { query: typeChoices, types: allTypes } = useChallanTypeChoices(
    companyId,
    date || todayIso(),
  );
  const types = useMemo(
    () =>
      onSwitchType
        ? allTypes
        : allTypes.filter((type) => type.challanType !== "job_work"),
    [allTypes, onSwitchType],
  );
  const chosenType = types.find((type) => type.id === typeId) ?? null;
  const { whenReady, setupDialog } = useChallanSetup(companyId, types);
  const nextNumbers = useQuery({
    ...nextJobWorkNumbersQuery(account, companyId),
    enabled: Boolean(account && companyId && delivery),
  }).data;

  // The orders this form was opened with, taken once.
  const [openedWith] = useState(() =>
    saved
      ? []
      : [...new Set((prefillRowIds ?? []).map((id) => id.trim()))].filter(
          Boolean,
        ),
  );
  const [linkedIds] = useState(() =>
    groups.flatMap((group) => (group.orderId ? [group.orderId] : [])),
  );
  const [loading, setLoading] = useState(
    openedWith.length > 0 || (delivery && linkedIds.length > 0),
  );
  const [notice, setNotice] = useState<{
    text: string;
    retry: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    /** Makes a lot of each order the form was opened with. */
    const openOrders = async () => {
      const found = await loadOrderRowsByIds(companyId, openedWith, signal);
      const party = found[0]?.partyId;
      const rows = found.filter((row) => row.partyId === party);
      const made = await Promise.all(
        rows.map((row) => groupFromOrderRow(companyId, row, signal)),
      );
      if (signal.aborted) return;
      const skipped = found.length - rows.length;
      setNotice(
        !party
          ? { text: "Could not find those orders.", retry: false }
          : skipped
            ? {
                text: `Skipped ${fmtInt(skipped)} ${skipped === 1 ? "order" : "orders"} from another party. One delivery challan holds one party.`,
                retry: false,
              }
            : null,
      );
      if (!party) return;
      address.choose(
        party,
        rows.find((row) => row.deliveryLocationId)?.deliveryLocationId,
      );
      yarn.focusWeightOf(made[0]?.boxes[0]?.key ?? "");
      setGroups(made);
    };
    /** Brings the live progress and returned lots of a saved challan's orders. */
    const refreshOrders = async () => {
      const [rows, lots] = await Promise.all([
        loadOrderRowsByIds(companyId, linkedIds, signal),
        Promise.all(
          linkedIds.map((id) =>
            returnedLotsOf(companyId, id, signal).catch(() => []),
          ),
        ),
      ]);
      if (signal.aborted) return;
      setGroups((current) =>
        current.map((group) => {
          const row = rows.find((entry) => entry.id === group.orderId);
          return row
            ? {
                ...group,
                orderNo: row.orderNo,
                partyName: row.partyName,
                progress: row.progress,
                returnedLots: lots[linkedIds.indexOf(row.id)] ?? [],
              }
            : group;
        }),
      );
    };
    void (openedWith.length ? openOrders() : refreshOrders())
      .catch(() => {
        // A saved challan can be edited without the live figures.
        if (!signal.aborted && openedWith.length)
          setNotice({ text: "Could not load the chosen orders.", retry: true });
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each try
  }, [attempt]);

  const waitingForType = Boolean(
    draft && typeId && !chosenType && typeChoices.isPending,
  );

  // The orders this party has, to tick into the challan.
  const [showOtherOpen, setShowOtherOpen] = useState(false);
  const [pickerExpanded, setPickerExpanded] = useState(false);
  const [withoutOrder, setWithoutOrder] = useState(false);
  const readyQuery = useQuery({
    // Under "orders", so a saved challan or return reads them again.
    queryKey: ["orders", account, companyId, "party-ready", partyId ?? ""],
    enabled: Boolean(account && companyId && partyId && delivery),
    queryFn: ({ signal }) =>
      fetchPartyOrderRows(companyId, partyId ?? "", "ready", signal),
    staleTime: 10_000,
  });
  const allQuery = useQuery({
    queryKey: ["orders", account, companyId, "party-open", partyId ?? ""],
    enabled: Boolean(
      account && companyId && partyId && delivery && showOtherOpen,
    ),
    queryFn: ({ signal }) =>
      fetchPartyOrderRows(companyId, partyId ?? "", undefined, signal),
    staleTime: 10_000,
  });
  const readyRows = readyQuery.data;
  const otherOpenRows = useMemo(() => {
    const ready = new Set(readyRows?.map((row) => row.id));
    return (allQuery.data ?? []).filter(
      (row) =>
        row.status !== "completed" &&
        row.status !== "cancelled" &&
        !ready.has(row.id) &&
        !isOrderRowReady(row),
    );
  }, [allQuery.data, readyRows]);

  /** Orders ticked a moment ago, while their lots are still on the way. */
  const [adding, setAdding] = useState<readonly string[]>([]);
  const addingRef = useRef(new Set<string>());
  const pickedKey = [
    ...groups.flatMap((group) => (group.orderId ? [group.orderId] : [])),
    ...adding,
  ].join(",");
  const pickedIds = useMemo(
    () => new Set(pickedKey.split(",").filter(Boolean)),
    [pickedKey],
  );
  const stopAdding = (id: string) => {
    addingRef.current.delete(id);
    setAdding([...addingRef.current]);
  };
  /** Runs at once, or after a question when it would lose typed weights. */
  const afterAsking = async (
    losing: typeof groups,
    title: string,
    run: () => void,
  ) => {
    const weighed = losing.some((group) =>
      group.boxes.some((box) => box.grossKg.trim()),
    );
    if (
      !weighed ||
      (await confirm({
        title,
        description: "The typed boxes will be lost.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      run();
  };
  const toggleOrder = async (row: OrderRowItem) => {
    if (addingRef.current.has(row.id)) {
      stopAdding(row.id);
      return;
    }
    const mine = groups.find((group) => group.orderId === row.id);
    if (mine) {
      await afterAsking([mine], "Remove this order?", () =>
        edits.removeGroup(mine.key),
      );
      return;
    }
    if (!address.addressId && row.deliveryLocationId)
      address.setAddressId(row.deliveryLocationId);
    addingRef.current.add(row.id);
    setAdding([...addingRef.current]);
    try {
      const made = await groupFromOrderRow(companyId, row);
      // Unticked, or another party chosen, while it was on the way.
      if (!addingRef.current.has(row.id)) return;
      yarn.focusWeightOf(made.boxes[0]?.key ?? "");
      setGroups((current) => [
        ...current.filter((group) => !isBlankGroup(group)),
        withPackOf(made, current.at(-1)),
      ]);
    } catch (error) {
      if (addingRef.current.has(row.id))
        toast.error("Could not add the order", {
          description: friendlyError(error),
        });
    } finally {
      stopAdding(row.id);
    }
  };
  const toggleLatest = useRef(toggleOrder);
  useLayoutEffect(() => {
    toggleLatest.current = toggleOrder;
  });
  const onToggleOrder = useCallback(
    (row: OrderRowItem) => void toggleLatest.current(row),
    [],
  );

  const chooseParty = (next: string | null) => {
    if (next === partyId) return;
    void afterAsking(
      groups.filter((group) => group.orderId),
      "Change the party?",
      () => {
        address.choose(next);
        setErrors((current) => ({ ...current, party: undefined }));
        // Orders belong to the party before.
        addingRef.current.clear();
        setAdding([]);
        setGroups((current) => {
          const own = current.filter((group) => !group.orderId);
          return own.length ? own : [blankDeliveryGroup()];
        });
        setShowOtherOpen(false);
        setPickerExpanded(false);
        setWithoutOrder(false);
      },
    );
  };

  const saveLatest = useRef<(print: boolean) => void>(() => {});
  const number = useChallanNumber({
    companyId,
    // A draft has no number until it is saved as a challan.
    type: draft || !chosenType?.ready ? null : chosenType,
    typeKey: typeId,
    date,
    saved: initialDraft,
    disabled: busy,
    onResume: (print) => saveLatest.current(print),
  });

  // What someone typed or chose, without the figures read beside it.
  const snapshot = [
    challanType,
    typeId,
    date,
    address.chosen,
    remarks,
    tareItems,
    delivery
      ? groups.map(
          ({ key, orderId, lotId, lotNo, denier, colorId, finish, boxes }) => ({
            key,
            orderId,
            lotId,
            lotNo,
            denier,
            colorId,
            finish,
            boxes,
          }),
        )
      : items,
    reason,
    number.typed,
  ];
  // The orders a form opens with are its starting state, not a change.
  const [baseline, setBaseline] = useState<unknown[] | null>(
    openedWith.length ? null : snapshot,
  );
  if (baseline === null && !loading) setBaseline(snapshot);
  // An empty new challan or draft has nothing to lose, so it just closes.
  const nothingEntered =
    !initialDraft &&
    isEmptyChallan({
      partyId,
      remarks,
      tareItems,
      ...(delivery ? { lots: groups } : { rows: items }),
    });
  const dirty =
    baseline !== null && !nothingEntered && isSnapshotDirty(baseline, snapshot);
  const touched = dirty || busy;
  useEffect(() => onTouched(touched), [onTouched, touched]);
  const leave = useCleanLeave(touched, () => setBaseline(snapshot));
  const { requestBack, confirmLeave, dialog } = useDiscardGuard(dirty, () =>
    leave(onBack),
  );

  const chooseType = async (next: string) => {
    const picked = types.find((type) => type.id === next);
    if (!picked) return;
    if (picked.challanType === "job_work") {
      confirmLeave(() =>
        whenReady(picked, () => leave(() => onSwitchType?.(next))),
      );
      return;
    }
    const { challanType: kind } = picked;
    // The other kind has its own table, so what was typed in this one goes.
    const swaps = kind !== challanType;
    const typed = delivery
      ? !groups.every(isBlankGroup)
      : !isEmptyChallan({ rows: items });
    if (
      swaps &&
      typed &&
      !(await confirm({
        title: "Change the challan type?",
        description: "The typed boxes will be lost.",
        confirmLabel: "Change",
        destructive: true,
      }))
    )
      return;
    whenReady(picked, () => {
      setTypeId(next);
      setChallanType(kind);
      setErrors((current) => ({ ...current, type: undefined }));
      if (!swaps) return;
      addingRef.current.clear();
      setAdding([]);
      setGroups([blankDeliveryGroup()]);
      setItems(firstItems());
    });
  };

  // A new challan waits with its blank card while the party has orders to tick.
  const hideBlankCard =
    Boolean(partyId) &&
    !saved &&
    !withoutOrder &&
    (readyQuery.isPending || Boolean(readyRows?.length)) &&
    groups.length === 1 &&
    isBlankGroup(groups[0]);
  const shownGroups = hideBlankCard ? [] : groups;
  const numbers = groupNumbers(
    groups,
    nextNumbers?.lot,
    nextNumbers?.deliveryBox,
  );
  const totals = delivery
    ? shownGroups.length
      ? sumBoxMetrics(
          shownGroups.flatMap((group) =>
            group.boxes.map((box) => computeBoxMetrics(box, tareItems)),
          ),
        )
      : EMPTY_CHALLAN_TOTALS
    : customTotals(items, tareItems);
  const finishOrderIds = delivery
    ? [
        ...new Set(
          groups.flatMap((group) =>
            group.orderId && finishesOrder(group, tareItems)
              ? [group.orderId]
              : [],
          ),
        ),
      ]
    : [];
  const reopenCount = delivery
    ? reopenCountForEdit(initialDraft?.finishOrderIds ?? [], finishOrderIds)
    : 0;

  /** The challan as it is sent, as a draft or to be saved. */
  const fields = (rows: readonly ChallanItemDraft[]) => ({
    companyId,
    challanType,
    typeId,
    date,
    partyId,
    partyName,
    deliveryLocationId: address.addressId,
    deliveryLocationLabel: address.address,
    tareItems,
    remarks: remarks.trim(),
    rows: rows.map((row) => ({
      ...row,
      colorLabel:
        colorNameOf(masters.yarn.colorOptions, row.colorId) ||
        (row.colorId ? row.colorLabel : ""),
    })),
  });
  const rows = (): ChallanItemDraft[] =>
    delivery
      ? groups.flatMap((group) =>
          group.boxes.map((box) => ({
            ...box,
            bags: box.bags ?? "",
            lotNo: group.lotNo.trim(),
            denier: group.denier.trim(),
            colorId: group.colorId,
            colorLabel: group.colorLabel,
            orderId: group.orderId,
            lotId: group.lotId,
            // Boxes of one unnumbered lot get one number between them.
            lotKey:
              !group.lotNo.trim() && !group.lotId && group.boxes.length > 1
                ? group.key
                : null,
          })),
        )
      : items;

  const saveDraft = () =>
    drafting.save({ ...fields(rows()), typeName: chosenType?.name ?? "" }, () =>
      leave(onSaved),
    );

  const handleSubmit = (print: boolean) => {
    if (busy || number.holdSave(print)) return;
    const head = headErrors({
      needsType: !initialDraft && !chosenType,
      date,
      invalidDate,
      partyId,
      party: "Party",
    });
    setErrors(head);
    const messages = Object.values(head);
    if (delivery) {
      messages.push(...yarn.check(shownGroups, "required"));
      if (!shownGroups.length) messages.push("Choose an order or add yarn.");
    } else {
      const found = checkItems(items, tareItems);
      setItemErrors(found);
      setItemsMissing(!items.length);
      messages.push(
        ...Object.values(found).flatMap((issues) => Object.values(issues)),
      );
      if (!items.length) messages.push("Add at least one item.");
    }
    if (notifyFormErrors(messages)) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const parsed = challanFieldsSchema.safeParse(
      fields(
        rows().map((row) => ({
          ...row,
          grossKg: weightToSave(row.grossKg),
          packingTareKg: weightToSave(row.packingTareKg),
        })),
      ),
    );
    if (!parsed.success) {
      notifyFormErrors(challanIssueTexts(parsed.error.issues));
      return;
    }
    if (chosenType && !chosenType.ready && !initialDraft) {
      whenReady(chosenType, () => saveLatest.current(print));
      return;
    }
    let savedId = "";
    save(
      {
        fields: parsed.data,
        revision: initialDraft?.revision ?? null,
        reason,
        finishOrderIds,
        ...(number.typed ? { typedNumber: number.typed } : {}),
        ...(draft ? { draftId: draft.id } : {}),
      },
      async (body, reference) => {
        const written = await saveOperationEntry(
          "challan",
          body,
          initialDraft?.id ?? null,
          reference,
        );
        savedId = written.id;
        return written;
      },
      () => {
        if (chosenType && !initialDraft)
          rememberChallanType(companyId, chosenType.id);
        leave(() => onSaved(typeId ?? undefined));
        void invalidateFlowQueries(companyId);
        toast.success(initialDraft ? "Challan updated" : "Challan saved", {
          description: `${partyName} · ${fmtKg(totals.netKg)} kg net`,
          ...(savedId && onPrintSaved && !print
            ? {
                action: {
                  label: "Print",
                  onClick: () => onPrintSaved(savedId),
                },
              }
            : {}),
        });
        if (print && savedId) onPrintSaved?.(savedId);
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
  const title = initialDraft
    ? "Edit"
    : draft
      ? "Edit challan draft"
      : "New challan";
  const titleNumber = draft ? undefined : number.heading;

  if (loading || waitingForType)
    return (
      <FormLayerSkeleton
        form={delivery ? "challan" : "custom"}
        editing={Boolean(initialDraft)}
        title={title}
        number={titleNumber?.text}
        filled={openedWith.length > 0 || Boolean(initialDraft)}
        record={saved ?? undefined}
        onBack={requestBack}
      />
    );

  const cards = shownGroups.map((group, index) => (
    <DeliveryGroupCard
      key={group.key}
      group={group}
      index={index}
      removable={shownGroups.length > 1}
      phone={phone}
      disabled={busy}
      options={masters.yarn}
      tareItems={tareItems}
      errors={yarn.errors}
      autoLot={numbers[index]?.lot ?? ""}
      firstBox={numbers[index]?.box}
      firstRow={numbers[index]?.row ?? 1}
      edits={edits}
    />
  ));
  const tareRows = delivery
    ? shownGroups.flatMap((group, index) => {
        const auto = boxNumbers(group.boxes, numbers[index]?.box);
        return group.boxes.map((box, at) => ({
          key: box.key,
          label: boxLabel(box.boxNo, auto[at], group.denier),
          skipTareIds: box.skipTareIds,
        }));
      })
    : items.map((item, index) => ({
        key: item.key,
        label: [
          `Item ${index + 1}`,
          item.boxNo.trim() && `box ${item.boxNo.trim()}`,
        ]
          .filter(Boolean)
          .join(", "),
        skipTareIds: item.skipTareIds,
      }));

  return (
    <WorkPage
      id="challan-form"
      width="wide"
      title={title}
      number={titleNumber}
      name={initialDraft ? titleNumber?.text : undefined}
      onBack={requestBack}
      backDisabled={busy}
      actionsClassName="form-page-actions"
      actions={
        <ChallanFormActions
          formId={FORM_ID}
          operation={operation}
          draftSaving={drafting.saving}
          saveLabel={initialDraft ? "Save changes" : "Save challan"}
          onDraft={initialDraft ? undefined : saveDraft}
          onPrint={() => handleSubmit(true)}
        />
      }
    >
      {number.dialog}
      {dialog}
      {confirmDialog}
      {setupDialog}
      {recovery && <UnconfirmedSave message={recovery.message} />}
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
            value: typeId,
            saved: initialDraft
              ? { id: initialDraft.typeId, name: initialDraft.typeName }
              : null,
            disabled: Boolean(initialDraft),
            onChange: (next) => void chooseType(next),
          }}
          date={date}
          onDate={(next) => {
            setDate(next);
            setErrors((current) => ({ ...current, date: undefined }));
          }}
          onInvalidDate={setInvalidDate}
          party="Party"
          partyOptions={masters.partyOptions}
          partiesPending={masters.partiesPending}
          address={address}
          onParty={chooseParty}
          errors={errors}
        />

        <div className="job-section">
          <TareBar
            title={delivery ? "Yarn" : "Items"}
            ready={!delivery || shownGroups.length > 0}
            options={tareOptions}
            items={tareItems}
            rows={tareRows}
            rowsName={delivery ? "boxes" : "items"}
            disabled={busy}
            onChangeItems={(next) => {
              yarn.changeTareItems(next);
              setItems((current) => patchTareSkips(current, { keep: next }));
            }}
            onSkip={(itemId, rowKeys, skip) => {
              edits.skipTare(itemId, rowKeys, skip);
              setItems((current) =>
                patchTareSkips(current, { itemId, rowKeys, skip }),
              );
            }}
          />
          {delivery && (
            <>
              {notice && (
                <ScreenNotice
                  tone="warning"
                  action={
                    notice.retry ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setNotice(null);
                          setLoading(true);
                          setAttempt((current) => current + 1);
                        }}
                      >
                        Try again
                      </Button>
                    ) : undefined
                  }
                >
                  {notice.text}
                </ScreenNotice>
              )}
              {reopenCount > 0 && (
                <ScreenNotice>
                  {reopenWarningText(reopenCount, "edit")}
                </ScreenNotice>
              )}
              {partyId && !initialDraft && (
                <ReadyOrderRowsPicker
                  partyName={partyName || "party"}
                  readyRows={readyRows}
                  otherOpenRows={otherOpenRows}
                  selectedLineIds={pickedIds}
                  loading={
                    readyQuery.isPending ||
                    (showOtherOpen && allQuery.isPending)
                  }
                  collapsed={pickedIds.size > 0}
                  expanded={pickerExpanded}
                  showOtherOpen={showOtherOpen}
                  onExpand={setPickerExpanded}
                  onShowOtherOpen={setShowOtherOpen}
                  onToggleRow={onToggleOrder}
                />
              )}
            </>
          )}
          {delivery ? (
            <>
              {cards.length > 0 &&
                (phone ? (
                  <div className="dc-groups">{cards}</div>
                ) : (
                  <LotCards label="Yarn and boxes">{cards}</LotCards>
                ))}
              <div className="dc-groups-toolbar">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    hideBlankCard ? setWithoutOrder(true) : yarn.addGroup()
                  }
                >
                  <Plus aria-hidden />
                  Add yarn without an order
                </Button>
              </div>
            </>
          ) : (
            <CustomChallanItems
              items={items}
              phone={phone}
              options={masters.yarn}
              errors={itemErrors}
              missing={itemsMissing}
              tareItems={tareItems}
              {...itemEdits}
            />
          )}
        </div>

        <ChallanFoot totals={totals}>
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
          {initialDraft && (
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
