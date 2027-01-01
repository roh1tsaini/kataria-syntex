import { useRef, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { saveChallanDraft } from "@kataria-syntex/app-core/operation-registers";
import { newSaveReference } from "@kataria-syntex/app-core/save-once";
import {
  challanDraftFieldsSchema,
  type ChallanDraftFields,
  type ChallanDraftRecord,
} from "@kataria-syntex/shared/challan";
import { isEmptyChallan } from "@kataria-syntex/shared/challan-core";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { storeChallanDraft } from "@/lib/operation-queries";
import { toast } from "@/ui/components/toast";
import { challanIssueTexts } from "@/ui/lib/challan-issues";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { usePendingSaveGuard } from "./use-pending-save-guard";

/** One request to save a draft, sent again as it was until it is answered. */
type Attempt = {
  id: string | null;
  revision: number | null;
  fields: ChallanDraftFields;
  reference: ReturnType<typeof newSaveReference>;
};

/** Saves a half-filled challan form as a draft, once however often it is sent. */
export function useDraftSave(
  companyId: string,
  draft: ChallanDraftRecord | null,
) {
  const [saving, setSaving] = useState(false);
  const saved = useRef(draft);
  const unanswered = useRef<Attempt | null>(null);

  /**
   * A save whose answer was lost may have landed, so it is sent again first.
   * What was typed since then goes on top of it.
   */
  const send = async (fields: ChallanDraftFields) => {
    for (;;) {
      const attempt = (unanswered.current ??= {
        id: saved.current?.id ?? null,
        revision: saved.current?.revision ?? null,
        fields,
        reference: newSaveReference(),
      });
      try {
        const answer = await saveChallanDraft(
          companyId,
          { fields: attempt.fields, revision: attempt.revision },
          attempt.id,
          attempt.reference,
        );
        saved.current = answer.draft;
      } catch (error) {
        // A refusal proves that nothing was stored.
        if (
          error instanceof ApiError &&
          error.status >= 400 &&
          error.status < 500
        )
          unanswered.current = null;
        throw error;
      }
      unanswered.current = null;
      const made = saved.current;
      if (made && JSON.stringify(attempt.fields) === JSON.stringify(fields)) {
        // The form may go on to another challan, with a draft of its own.
        saved.current = draft;
        return made;
      }
    }
  };
  usePendingSaveGuard(saving);

  const save = (
    fields: Parameters<typeof challanDraftFieldsSchema.safeParse>[0],
    onSaved: (made: ChallanDraftRecord) => void,
  ) => {
    if (saving) return;
    const parsed = challanDraftFieldsSchema.safeParse(fields);
    if (!parsed.success) {
      notifyFormErrors(challanIssueTexts(parsed.error.issues));
      return;
    }
    if (isEmptyChallan(parsed.data)) {
      toast.info("Nothing to save yet");
      return;
    }
    setSaving(true);
    void send(parsed.data)
      .then((made) => {
        storeChallanDraft(companyId, made);
        toast.success("Draft saved", {
          description: "Find it in Challans, under Drafts.",
        });
        onSaved(made);
        void invalidateFlowQueries(companyId);
      })
      .catch((error: unknown) => {
        toast.error("Could not save the draft", {
          description: friendlyError(error),
        });
      })
      .finally(() => setSaving(false));
  };
  return { saving, save };
}
