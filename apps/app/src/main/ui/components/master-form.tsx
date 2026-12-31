import { slashTitle } from "@/ui/components/heading-text";
import { useId, useRef, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { toastSuccess, toastUpdate } from "@kataria-syntex/app-core/toast";
import {
  MASTER_LISTS,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import {
  masterInputSchema,
  newMaster,
  type MasterInput,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import { toIndianPhone } from "@kataria-syntex/shared/phone";
import { saveMasterRecord } from "@/lib/business-api";
import { LoadingButton } from "@/ui/components/loading-button";
import { MasterFields } from "@/ui/components/master-fields";
import { CloseButton } from "@/ui/components/icon-button";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import "@/ui/styles/job-work.css";
import "@/ui/styles/masters.css";

/** Master snapshot for dirty checks: normalized phones, blank rows and duplicates do not count. */
function comparableMaster(value: MasterInput): MasterInput {
  if (value.kind === "party") {
    const trimmed = value.mobile.trim();
    return {
      ...value,
      mobile: trimmed ? (toIndianPhone(trimmed) ?? trimmed) : "",
    };
  }
  if (value.kind !== "company") return value;
  const phones: string[] = [];
  const seen = new Set<string>();
  for (const phone of value.phones) {
    const trimmed = phone.trim();
    if (!trimmed) continue;
    const key = toIndianPhone(trimmed) ?? trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    phones.push(key);
  }
  return { ...value, phones };
}

export function MasterFormPage({
  kind,
  editing,
  onBack,
  onSaved,
}: {
  kind: MasterKind;
  editing: MasterRecord | null;
  onBack: () => void;
  onSaved: (record: MasterRecord) => void;
}) {
  const phone = useFormFactor();
  // The layer closes by removing its URL task, which unmounts this form at
  // once. Holding a local open flag lets Base UI play the sheet or dialog exit
  // first, then the layer closes when the exit reports back.
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState(
    () => editing ?? { ...newMaster(kind), name: "" },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const pendingClose = useRef<"back" | { saved: MasterRecord } | null>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const beginClose = (action: "back" | { saved: MasterRecord }) => {
    if (pendingClose.current) return;
    pendingClose.current = action;
    setOpen(false);
  };
  const finishClose = () => {
    const action = pendingClose.current;
    pendingClose.current = null;
    if (action === "back") onBackRef.current();
    else if (action) onSavedRef.current(action.saved);
  };
  // A pending save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(saving);
  const [baseline] = useState(draft);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    isSnapshotDirty(comparableMaster(baseline), comparableMaster(draft)),
    () => beginClose("back"),
  );
  // The Back action leaves only when no save is in flight.
  const requestBack = () => {
    if (pending.current || pendingClose.current) return;
    confirmBack();
  };
  const formRef = useRef<HTMLFormElement>(null);
  useEnterToNext(formRef);
  const formId = useId();
  const label =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const title = slashTitle(
    `${editing ? "Edit" : "Add"} ${label}`,
    editing?.name,
  );

  async function submit() {
    if (pending.current) return;
    const parsed = masterInputSchema.safeParse(draft);
    if (!parsed.success) {
      const issues = Object.fromEntries(
        parsed.error.issues.map((issue) => [
          issue.path.join("."),
          issue.message,
        ]),
      );
      setErrors(issues);
      notifyFormErrors(issues);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setSaving(true);
    setErrors({});
    try {
      const { record } = await saveMasterRecord(parsed.data, editing?.id);
      beginClose({ saved: record });
      if (editing) toastUpdate("Details saved");
      else toastSuccess("Record added");
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "master_name_taken") {
        setErrors({ name: friendlyError(cause) });
        notifyFormErrors(friendlyError(cause));
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      } else {
        notifyFormErrors(friendlyError(cause));
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      handoff="window"
      open={open}
      onOpenChange={(next) => {
        if (!next) requestBack();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) finishClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
        data-work-page="master-form"
        data-kind={kind}
        aria-describedby={undefined}
      >
        {dialog}
        {phone ? (
          <SheetTopBar
            title={title}
            back={{ label: "Close", onClick: requestBack, disabled: saving }}
            action={{
              label: editing ? "Save changes" : `Add ${label}`,
              form: formId,
              loading: saving,
              disabled: saving,
            }}
          />
        ) : (
          <div className="master-dialog-header">
            <DialogTitle>{title}</DialogTitle>
            <DialogClose
              render={
                <CloseButton
                  className="master-dialog-close"
                  disabled={saving}
                />
              }
            />
          </div>
        )}
        <div className="master-dialog-body">
          <form
            ref={formRef}
            id={formId}
            noValidate
            className="work-page-form"
            onSubmit={(event) => {
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              void submit();
            }}
          >
            <fieldset disabled={saving} className="work-page-form">
              <MasterFields value={draft} onChange={setDraft} errors={errors} />
            </fieldset>
          </form>
        </div>
        {!phone && (
          <div className="master-dialog-footer">
            <DialogClose
              render={
                <Button variant="outline" disabled={saving}>
                  Cancel
                </Button>
              }
            />
            <LoadingButton
              type="submit"
              form={formId}
              loading={saving}
              disabled={saving}
            >
              {editing ? "Save changes" : `Add ${label}`}
            </LoadingButton>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
