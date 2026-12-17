import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess, toastUpdate } from "@kataria-syntex/app-core/toast";
import {
  MASTER_LISTS,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  masterInputSchema,
  newMaster,
  type MasterInput,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import { saveMasterRecord } from "@/lib/business-api";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  MasterFields,
  masterIssueMessage,
} from "@/ui/components/master-fields";
import { CloseButton } from "@/ui/components/icon-button";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/masters.css";

/** Company snapshot for dirty checks: blank rows, spacing and duplicates do not count. */
function comparableMaster(value: MasterInput): MasterInput {
  if (value.kind !== "company") return value;
  const phones: string[] = [];
  const seen = new Set<string>();
  for (const phone of value.phones) {
    const trimmed = phone.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phones.push(trimmed);
  }
  const legacyMobile = value.mobile.trim();
  if (phones.length === 0 && legacyMobile) phones.push(legacyMobile);
  return { ...value, phones, mobile: phones[0] ?? "" };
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
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "masters.manage");
  const [draft, setDraft] = useState(
    () => editing ?? { ...newMaster(kind), name: "" },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  // A pending save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(saving);
  const navigate = useNavigate();
  const [baseline] = useState(draft);
  const {
    requestBack: confirmBack,
    confirmLeave,
    dialog,
  } = useDiscardGuard(
    canManage &&
      isSnapshotDirty(comparableMaster(baseline), comparableMaster(draft)),
    onBack,
  );
  // The Back action leaves only when no save is in flight.
  const requestBack = () => {
    if (pending.current) return;
    confirmBack();
  };
  const openRecipe = (recipeId?: string) => {
    if (pending.current || !editing) return;
    const target = recipeId
      ? `/color-recipes?task=color:${editing.id}:${recipeId}`
      : `/color-recipes?task=color:${editing.id}`;
    confirmLeave(() => navigate(target));
  };
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const formId = useId();
  const label =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const title = `${canManage ? (editing ? "Edit" : "Add") : "View"} ${label}`;

  async function submit() {
    if (!canWork(useAuth.getState().user, "masters.manage") || pending.current)
      return;
    const parsed = masterInputSchema.safeParse(draft);
    if (!parsed.success) {
      const issues = Object.fromEntries(
        parsed.error.issues.map((issue) => [
          issue.path.join("."),
          masterIssueMessage(issue.path, issue.message),
        ]),
      );
      setErrors(issues);
      setError("Check the highlighted fields before saving.");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      const { record } = await saveMasterRecord(parsed.data, editing?.id);
      onSaved(record);
      if (editing) toastUpdate("Details saved");
      else toastSuccess("Record added");
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "master_name_taken") {
        setErrors({ name: friendlyError(cause) });
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      } else {
        setError(friendlyError(cause));
        // Save sits in the pinned footer, so bring the problem into view.
        requestAnimationFrame(() =>
          noticeRef.current?.scrollIntoView({
            block: "nearest",
            behavior: "instant",
          }),
        );
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) requestBack();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
        data-work-page="master-form"
        aria-describedby={undefined}
      >
        {dialog}
        <div className="master-dialog-header">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose
            render={
              <CloseButton className="master-dialog-close" disabled={saving} />
            }
          />
        </div>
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
            <fieldset
              disabled={saving || !canManage}
              className="work-page-form"
            >
              {error && (
                <div ref={noticeRef}>
                  <ScreenNotice tone="error">{error}</ScreenNotice>
                </div>
              )}
              <MasterFields
                value={
                  editing?.kind === "color" && draft.kind === "color"
                    ? { ...draft, recipes: editing.recipes }
                    : draft
                }
                onChange={setDraft}
                errors={errors}
                recordId={editing?.id}
                onOpenRecipe={openRecipe}
              />
            </fieldset>
          </form>
        </div>
        <div className="master-dialog-footer">
          <DialogClose
            render={
              <Button variant="outline" disabled={saving}>
                {canManage ? "Cancel" : "Close"}
              </Button>
            }
          />
          {canManage && (
            <LoadingButton
              type="submit"
              form={formId}
              loading={saving}
              disabled={saving}
            >
              {editing ? "Save changes" : `Add ${label}`}
            </LoadingButton>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
