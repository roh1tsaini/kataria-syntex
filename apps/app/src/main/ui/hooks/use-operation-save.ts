import { useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { readOperationSaveStatus } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { operationRequestResultSchema } from "@kataria-syntex/shared/challan";
import type { OperationKind } from "@kataria-syntex/shared/challan-core";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { toast } from "@/ui/components/toast";
import { usePendingSaveGuard } from "./use-pending-save-guard";

export type OperationSaveRecovery = {
  message: string;
  retryBlocked: boolean;
};

export type OperationSaveSnapshot = {
  busy: "write" | "check" | null;
  recovery: OperationSaveRecovery | null;
};

export type OperationSaveStatus = Awaited<
  ReturnType<typeof readOperationSaveStatus>
>;

type SaveIntent = {
  reference: StockOperationReference;
  write: () => Promise<{ id: string }>;
  onSaved: () => void;
  /** Shows a refusal where it belongs in the form. True when it did. */
  onRefused?: (error: unknown) => boolean;
  /**
   * The signed-in user this save belongs to, never an auth-version bump. The
   * server keys its receipt on `stock_operations(user_id, id)`, so an
   * auth-version bump for the same user leaves the save and its lookup intact,
   * while a sign-out or a switch to another user orphans both.
   */
  userId: string | null;
};

type OperationSaveOptions = {
  kind: OperationKind;
  onSnapshot: (snapshot: OperationSaveSnapshot) => void;
  /** Identity of the signed-in user. */
  readUserId?: () => string | null;
  /** Receipt read for one operation reference. */
  readStatus?: (
    reference: StockOperationReference,
  ) => Promise<OperationSaveStatus>;
  /** User-facing notices. */
  notify?: Pick<typeof toast, "error">;
};

const EMPTY_SNAPSHOT: OperationSaveSnapshot = { busy: null, recovery: null };

/**
 * One save intent per form: the original write, its receipt check and the
 * recovery panel all follow the same operation reference.
 *
 * Mounted state and user identity are tracked separately. `mounted` decides
 * whether React state may be written; identity decides whether the save still
 * belongs to this session. `pending` is dropped only through `drop()`, which
 * clears `unresolvedWrite` and `recovery` with it, so a live `pending` always
 * has a visible recovery panel and the navigation guard is never released over
 * an unresolved save.
 */
export function createOperationSaveController({
  kind,
  onSnapshot,
  readUserId = () => useAuth.getState().user?.id ?? null,
  readStatus = (reference) => readOperationSaveStatus(kind, reference),
  notify = toast,
}: OperationSaveOptions) {
  let pending: SaveIntent | null = null;
  let running = false;
  let mounted = false;
  /** True once a write may have committed without a receipt. Only a receipt clears it. */
  let unresolvedWrite = false;
  let busy: OperationSaveSnapshot["busy"] = null;
  let recovery: OperationSaveRecovery | null = null;

  function snapshot(): OperationSaveSnapshot {
    return { busy, recovery };
  }

  function publish() {
    if (mounted) onSnapshot(snapshot());
  }

  function setBusy(next: OperationSaveSnapshot["busy"]) {
    busy = next;
    publish();
  }

  function setRecovery(next: OperationSaveRecovery | null) {
    recovery = next;
    publish();
  }

  function sameUser(userId: string | null) {
    return readUserId() === userId;
  }

  /** Forgets one intent and every trace of it, so no orphaned guard is left. */
  function drop(intent: SaveIntent) {
    if (pending !== intent) return;
    pending = null;
    unresolvedWrite = false;
    setRecovery(null);
  }

  /** False once the intent no longer belongs to the mounted session. */
  function current(intent: SaveIntent) {
    if (!sameUser(intent.userId)) {
      drop(intent);
      return false;
    }
    return mounted;
  }

  function handleFailure(
    intent: SaveIntent,
    action: "write" | "check",
    error: unknown,
  ) {
    // A blocked retry is a deliberate 4xx the recovery panel explains; checking
    // it first keeps it out of the generic "could not save" toast, which would
    // drop the reason and re-offer a retry that cannot work.
    const blocked =
      error instanceof ApiError &&
      (error.code === "operation_expired" ||
        error.code === "operation_conflict");
    const settled =
      !blocked &&
      error instanceof ApiError &&
      !error.isNetworkError &&
      error.status >= 400 &&
      error.status < 500;
    // A settled 4xx on the first write proves the server stored nothing, so the
    // form may unlock and save again under a new reference. Once a write is
    // unresolved, a later 4xx may belong to a retry the server refused while the
    // earlier POST landed: only a matching receipt can clear that, so recovery
    // stays and the second write keeps `unresolvedWrite` set.
    if (settled && !unresolvedWrite) {
      drop(intent);
      if (intent.onRefused?.(error)) return;
      notify.error("Could not save", { description: friendlyError(error) });
      return;
    }
    if (action === "write") unresolvedWrite = true;
    setRecovery({
      message: blocked
        ? friendlyError(error)
        : action === "check"
          ? "Could not check the earlier save. Try checking again."
          : "The app could not confirm the save. Check its status or retry the original save.",
      retryBlocked: blocked || recovery?.retryBlocked === true,
    });
  }

  async function perform(intent: SaveIntent, action: "write" | "check") {
    if (running || !current(intent)) return;
    running = true;
    setBusy(action);
    let committed = false;
    try {
      if (action === "write") {
        operationRequestResultSchema.parse(await intent.write());
        committed = true;
      } else {
        const status = await readStatus(intent.reference);
        if (!current(intent)) return;
        if (status.status === "committed") {
          committed = true;
        } else if (status.status === "not_saved") {
          drop(intent);
          notify.error("The earlier save did not go through", {
            description: "Check the entry and save again.",
          });
        } else {
          setRecovery({
            message:
              "The earlier save is still unconfirmed. Check again or retry the original save if available.",
            retryBlocked: recovery?.retryBlocked === true,
          });
        }
      }
    } catch (error) {
      if (!current(intent)) return;
      handleFailure(intent, action, error);
    } finally {
      running = false;
      if (mounted) setBusy(null);
    }
    if (!committed || !current(intent)) return;
    drop(intent);
    intent.onSaved();
  }

  function save<T>(
    body: T,
    send: (
      body: T,
      reference: StockOperationReference,
    ) => Promise<{ id: string }>,
    onSaved: () => void,
    onRefused?: (error: unknown) => boolean,
  ) {
    if (running) return;
    if (pending) {
      // A pending save for this user is checked or resolved before another one
      // starts. An orphan without a recovery panel, or one left behind by a
      // previous user, is dropped instead of leaving the button dead.
      if (sameUser(pending.userId) && recovery) return;
      drop(pending);
    }
    const reference = { id: randomId(), createdAt: new Date().toISOString() };
    const intent: SaveIntent = {
      reference,
      write: () => send(body, reference),
      onSaved,
      onRefused,
      userId: readUserId(),
    };
    pending = intent;
    void perform(intent, "write");
  }

  function check() {
    if (pending) void perform(pending, "check");
  }

  function retry() {
    if (pending && recovery?.retryBlocked !== true)
      void perform(pending, "write");
  }

  return {
    mount() {
      mounted = true;
      publish();
    },
    unmount() {
      mounted = false;
      // Nothing can clear the busy flag after this point: the continuation
      // that would have is not allowed to publish. Clearing it here keeps the
      // next mount from republishing a stuck "write", while `pending` and its
      // recovery stay, so an unresolved save is still on screen after a
      // remount.
      setBusy(null);
    },
    save,
    check,
    retry,
    snapshot,
  };
}

export type OperationSaveController = ReturnType<
  typeof createOperationSaveController
>;

export function useOperationSave(kind: OperationKind) {
  const [state, setState] = useState<OperationSaveSnapshot>(EMPTY_SNAPSHOT);
  const controllerRef = useRef<OperationSaveController | null>(null);
  let controller = controllerRef.current;
  if (controller === null) {
    controller = createOperationSaveController({ kind, onSnapshot: setState });
    controllerRef.current = controller;
  }
  useLayoutEffect(() => {
    controller.mount();
    return () => controller.unmount();
  }, [controller]);
  const locked = state.busy !== null || state.recovery !== null;
  usePendingSaveGuard(locked);
  return {
    save: controller.save,
    busy: state.busy,
    recovery: state.recovery,
    locked,
    check: controller.check,
    retry: controller.retry,
  };
}
