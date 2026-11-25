import { useId, useMemo, useRef, useState } from "react";
import {
  friendlyError,
  toastSuccess,
  toastUpdate,
  useAuth,
} from "@kataria-syntex/app-core";
import {
  MASTER_LISTS,
  canWork,
  masterInputSchema,
  newMaster,
  type MasterInput,
  type MasterKind,
  type MasterRecord,
} from "@kataria-syntex/shared";
import { saveMasterRecord } from "@/lib/business-api";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  MasterFields,
  masterIssueMessage,
} from "@/ui/components/master-fields";
import { WorkPage } from "@/ui/components/work-page";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/masters.css";

function canonicalMasterPayload(value: MasterInput): unknown {
  const parsed = masterInputSchema.parse(value);
  switch (parsed.kind) {
    case "party": {
      const tags = parsed.jobWorker
        ? [...new Set([...parsed.tags, "job worker"])]
        : [...parsed.tags];
      tags.sort();
      return { ...parsed, tags };
    }
    case "color":
      return {
        ...parsed,
        recipes: parsed.recipes.map((recipe) => {
          const { version, ...content } = recipe;
          void version;
          return content;
        }),
      };
    default:
      return parsed;
  }
}

function hasMasterChanges(draft: MasterInput, original: MasterRecord): boolean {
  const parsed = masterInputSchema.safeParse(draft);
  // An invalid draft has necessarily diverged from the valid saved record,
  // so Save stays enabled to surface inline field errors on submit.
  if (!parsed.success) return true;
  if (parsed.data.kind !== original.kind) return true;
  return (
    JSON.stringify(canonicalMasterPayload(parsed.data)) !==
    JSON.stringify(canonicalMasterPayload(original))
  );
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
  // The Back action leaves only when no save is in flight.
  const requestBack = () => {
    if (pending.current) return;
    onBack();
  };
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const label =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const hasChanges = useMemo(
    () => (editing ? hasMasterChanges(draft, editing) : true),
    [draft, editing],
  );

  async function submit() {
    if (!canWork(useAuth.getState().user, "masters.manage") || pending.current)
      return;
    if (editing && !hasChanges) return;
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
      setError(friendlyError(cause));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <WorkPage
      id="master-form"
      width="form"
      title={`${canManage ? (editing ? "Edit" : "Add") : "View"} ${label}`}
      description={
        !canManage
          ? undefined
          : editing
            ? "Changes are kept in this record's history."
            : "Start with a name. Other details can be filled in later."
      }
      onBack={requestBack}
      backDisabled={saving}
    >
      <div className="master-form-column">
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
          <fieldset disabled={saving || !canManage} className="work-page-form">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            <MasterFields
              value={draft}
              onChange={setDraft}
              errors={errors}
              recordId={editing?.id}
            />
          </fieldset>
        </form>
        {canManage && (
          <div className="work-page-actions master-form-actions">
            <LoadingButton
              type="submit"
              form={formId}
              loading={saving}
              disabled={saving || (editing !== null && !hasChanges)}
              className="max-md:w-full"
            >
              {editing ? "Save changes" : `Add ${label}`}
            </LoadingButton>
          </div>
        )}
      </div>
    </WorkPage>
  );
}
