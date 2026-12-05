import { useEffect, useRef, useState } from "react";
import { fmtKg } from "@kataria-syntex/shared/format";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { WorkerSendCompleteSaveController } from "@kataria-syntex/app-core/worker-send-complete-save";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { LoadingButton } from "./loading-button";
import { Button } from "./ui/button";
import { ScreenNotice } from "./screen-notice";
import "@/ui/styles/job-work.css";

export function WorkerSendCompletePanel({
  companyId,
  sendId,
  balance,
  onComplete,
  onPendingChange,
  review,
  onReviewChange,
}: {
  companyId: string;
  sendId: string;
  balance: WorkerSendBalanceRecord;
  onComplete: () => void;
  onPendingChange: (pending: boolean) => void;
  review: boolean;
  onReviewChange: (review: boolean) => void;
}) {
  const controllerRef = useRef<WorkerSendCompleteSaveController | null>(null);
  const getController = () => {
    if (!controllerRef.current)
      controllerRef.current = new WorkerSendCompleteSaveController({
        readCurrentContext: readWorkerSaveContext,
      });
    return controllerRef.current;
  };
  const [state, setState] = useState<
    ReturnType<WorkerSendCompleteSaveController["getState"]>
  >({ status: "idle" });
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);
  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );
  const run = async (
    action: (controller: WorkerSendCompleteSaveController) => Promise<unknown>,
  ) => {
    const controller = getController();
    try {
      setError(null);
      const pending = action(controller);
      setState(controller.getState());
      await pending;
      if (controllerRef.current !== controller) return;
      const current = controller.getState();
      setState(current);
      if (current.status === "committed" && !finished.current) {
        finished.current = true;
        onComplete();
      }
    } catch (failure) {
      if (controllerRef.current !== controller) return;
      setError(friendlyError(failure));
      setState(controller.getState());
    }
  };
  const busy =
    state.status === "saving" ||
    state.status === "checking" ||
    state.status === "committed";
  const fresh = state.status === "rejected" && state.freshInputRequired;
  const unresolved =
    state.status === "saving" ||
    state.status === "checking" ||
    state.status === "uncertain";
  // One notice: a save the panel refused and a save it could not confirm say
  // the same thing, so they never stack two error banners.
  const notice =
    error ??
    (state.status === "uncertain" || state.status === "rejected"
      ? state.error.message
      : null);
  useEffect(() => {
    onPendingChange(unresolved);
    return () => onPendingChange(false);
  }, [unresolved, onPendingChange]);
  if (balance.revision < 1) return null;
  return (
    <div className="job-case-item" aria-label="Complete worker return">
      {!review ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => onReviewChange(true)}>
            Mark fully returned
          </Button>
        </div>
      ) : (
        <>
          <p className="text-(length:--text-body) tabular-nums">
            Sent {fmtKg(balance.quantities.sentNetKg)} kg ·{" "}
            {balance.quantities.receivedKg === null
              ? "Returned weight unknown"
              : `Received ${fmtKg(balance.quantities.receivedKg)} kg`}
          </p>
          {notice && <ScreenNotice tone="error">{notice}</ScreenNotice>}
          <div className="job-inline-actions">
            {state.status === "uncertain" ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    void run((controller) => controller.check());
                  }}
                >
                  Check completion status
                </Button>
                <Button
                  variant="outline"
                  disabled={Boolean(state.retryBlocked)}
                  onClick={() => {
                    void run((controller) => controller.retry());
                  }}
                >
                  Retry original save
                </Button>
              </>
            ) : fresh ? (
              <Button onClick={onComplete}>Reload current send</Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => onReviewChange(false)}
                >
                  Cancel
                </Button>
                <LoadingButton
                  loading={busy}
                  onClick={() => {
                    void run((controller) =>
                      controller.submit({
                        companyId,
                        sendId,
                        expectedRevision: balance.revision,
                      }),
                    );
                  }}
                >
                  Mark fully returned
                </LoadingButton>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
