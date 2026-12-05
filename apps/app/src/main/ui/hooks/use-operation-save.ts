import { useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { readOperationSaveStatus } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { operationRequestResultSchema } from "@kataria-syntex/shared/packing-challan";
import type { OperationKind } from "@kataria-syntex/shared/packing-challan-core";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { registerAccountKey } from "@/lib/query";
import { toast } from "@/ui/components/toast";
import { usePendingSaveGuard } from "./use-pending-save-guard";

type Intent = {
  reference: StockOperationReference;
  write: () => Promise<{ id: string }>;
  onSaved: () => void;
  account: string | null;
};

export function useOperationSave(kind: OperationKind | "color_recipe") {
  const [busy, setBusy] = useState<"write" | "check" | null>(null);
  const [recovery, setRecovery] = useState<{
    message: string;
    retryBlocked: boolean;
  } | null>(null);
  const pending = useRef<Intent | null>(null);
  const running = useRef(false);
  const mounted = useRef(false);
  const locked = busy !== null || recovery !== null;
  usePendingSaveGuard(locked);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function perform(intent: Intent, action: "write" | "check") {
    const current = () =>
      mounted.current &&
      intent.account === registerAccountKey(useAuth.getState().user);
    if (running.current || !current()) return;
    running.current = true;
    setBusy(action);
    let committed = false;
    try {
      if (action === "write") {
        operationRequestResultSchema.parse(await intent.write());
        committed = true;
      } else {
        const status = await readOperationSaveStatus(kind, intent.reference);
        if (!current()) return;
        if (status.status === "committed") {
          committed = true;
        } else if (status.status === "not_saved") {
          pending.current = null;
          setRecovery(null);
          toast.error("The earlier save did not go through", {
            description: "Review the fields and save again.",
          });
        } else {
          setRecovery(
            (previous) =>
              previous && {
                ...previous,
                message:
                  "The earlier save is still unconfirmed. Check again or retry the original save if available.",
              },
          );
        }
      }
    } catch (error) {
      if (!current()) return;
      // A blocked retry is a deliberate 4xx the recovery panel explains;
      // checking it first keeps it out of the generic "could not save" toast,
      // which would drop the reason and re-offer a retry that cannot work.
      const blocked =
        error instanceof ApiError &&
        (error.code === "operation_expired" ||
          error.code === "operation_conflict");
      if (
        !blocked &&
        !recovery &&
        error instanceof ApiError &&
        !error.isNetworkError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        pending.current = null;
        toast.error("Could not save", { description: friendlyError(error) });
        return;
      }
      setRecovery((previous) => ({
        message: blocked
          ? friendlyError(error)
          : action === "check"
            ? "Could not check the earlier save. Try checking again."
            : "The app could not confirm the save. Check its status or retry the original save.",
        retryBlocked: blocked || previous?.retryBlocked === true,
      }));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(null);
    }
    if (committed && current()) {
      pending.current = null;
      setRecovery(null);
      intent.onSaved();
    }
  }

  function save<T>(
    body: T,
    send: (
      body: T,
      reference: StockOperationReference,
    ) => Promise<{ id: string }>,
    onSaved: () => void,
  ) {
    if (pending.current || running.current) return;
    const reference = { id: randomId(), createdAt: new Date().toISOString() };
    const intent: Intent = {
      reference,
      write: () => send(body, reference),
      onSaved,
      account: registerAccountKey(useAuth.getState().user),
    };
    pending.current = intent;
    void perform(intent, "write");
  }

  function check() {
    if (pending.current) void perform(pending.current, "check");
  }

  function retry() {
    if (pending.current && !recovery?.retryBlocked)
      void perform(pending.current, "write");
  }

  return { save, busy, recovery, locked, check, retry };
}
