import { useId, useRef, useState } from "react";
import { friendlyError, toastSuccess } from "@kataria-syntex/app-core";
import {
  MASTER_LISTS,
  masterInputSchema,
  newMaster,
  type MasterKind,
  type MasterRecord,
} from "@kataria-syntex/shared";
import { saveMasterRecord } from "@/lib/business-api";
import { DialogIconButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { MasterFields } from "@/ui/components/master-fields";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { ScreenNotice } from "@/ui/components/screen-notice";

export function MasterFormDialog({
  open,
  onOpenChange,
  kind,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: MasterKind;
  editing: MasterRecord | null;
  onSaved: (record: MasterRecord) => void;
}) {
  const [draft, setDraft] = useState(
    () => editing ?? { ...newMaster(kind), name: "" },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const label =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";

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
      setError("Check the highlighted fields before saving.");
      requestAnimationFrame(() => {
        const invalid = formRef.current?.querySelector<HTMLElement>(
          '[aria-invalid="true"]',
        );
        invalid?.focus();
        invalid?.scrollIntoView({ block: "center" });
      });
      return;
    }
    pending.current = true;
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      const { record } = await saveMasterRecord(parsed.data, editing?.id);
      onSaved(record);
      toastSuccess(editing ? "Details saved" : "Record added");
      onOpenChange(false);
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending.current) onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        initialFocus={titleRef}
        className={`master-dialog gap-0 overflow-hidden p-0 ${kind === "quality" || kind === "tare_item" ? "master-form-compact" : ""}`}
      >
        <DialogHeader className="receipt-form-header">
          <div className="receipt-form-heading">
            <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
              {editing ? "Edit" : "Add"} {label}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? "Changes are kept in this record's history."
                : "Start with a name. Other details can be filled in later."}
            </DialogDescription>
          </div>
          <DialogIconButton className="receipt-form-close" disabled={saving} />
        </DialogHeader>
        <form
          ref={formRef}
          id={formId}
          noValidate
          className="min-h-0 flex-1 overflow-y-auto"
          onSubmit={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={saving} className="master-form-content">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            <MasterFields
              value={draft}
              onChange={setDraft}
              errors={errors}
              recordId={editing?.id}
            />
          </fieldset>
        </form>
        <DialogFooter presentation="form" className="m-0 rounded-none">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <LoadingButton type="submit" form={formId} loading={saving}>
            {editing ? "Save changes" : "Add record"}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
