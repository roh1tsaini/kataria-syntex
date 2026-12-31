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
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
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
  const [draft, setDraft] = useState(
    () => editing ?? { ...newMaster(kind), name: "" },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  // A pending save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(saving);
  const [baseline] = useState(draft);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(comparableMaster(baseline), comparableMaster(draft)),
    onBack,
  );
  const formRef = useRef<HTMLFormElement>(null);
  useEnterToNext(formRef);
  const formId = useId();
  const label =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const title = editing ? slashTitle(editing.name, "Edit") : `Add ${label}`;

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
      if (editing) toastUpdate("Details saved");
      else toastSuccess("Record added");
      onSaved(record);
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
    <WorkPage
      id="master-form"
      width="form"
      title={title}
      onBack={() => {
        if (!pending.current) requestBack();
      }}
      backDisabled={saving}
      actions={
        <LoadingButton
          type="submit"
          form={formId}
          loading={saving}
          disabled={saving}
        >
          {editing ? "Save changes" : `Add ${label}`}
        </LoadingButton>
      }
    >
      {dialog}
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
    </WorkPage>
  );
}
