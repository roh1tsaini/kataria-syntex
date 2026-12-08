import { WORKER_SEND_COMPLETE_SCOPE } from "@kataria-syntex/shared/worker-send-balance-core";
import {
  workerSendCompleteResultSchema,
  workerSendCompleteSchema,
  type WorkerSendCompleteInput,
  type WorkerSendCompleteResult,
} from "@kataria-syntex/shared/worker-send-balance";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { isUncertainSaveError } from "./save-outcome-save";
import { friendlyError } from "./errors";
import { randomId } from "./id";
import type { RawCreateSaveContext } from "./raw-create-save";

export type WorkerSendCompleteContext = RawCreateSaveContext;

type WorkerSendCompleteError = { code: string; message: string };

type WorkerSendCompleteRejection =
  | "invalid_input"
  | "invalid_context"
  | "payload_mismatch"
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "update_required"
  | "rate_limited"
  | "conflict"
  | "expired"
  | "rejected";

type WorkerSendCompleteSaveState =
  | { status: "idle" | "invalidated" }
  | { status: "saving" | "checking" }
  | {
      status: "uncertain";
      error: WorkerSendCompleteError;
      retryBlocked?: "conflict" | "expired";
    }
  | {
      status: "committed";
      /** Completion proof only. Reload the current send and balance for display. */
      result: WorkerSendCompleteResult;
    }
  | {
      status: "rejected";
      reason: WorkerSendCompleteRejection;
      error: WorkerSendCompleteError;
      freshInputRequired?: true;
    };

type WorkerSendCompleteSaveOptions = {
  /** Return a context only while job_work.manage is currently permitted. */
  readCurrentContext: () => WorkerSendCompleteContext | null;
};

type Intent = {
  context: WorkerSendCompleteContext;
  input: WorkerSendCompleteInput;
  reference: StockOperationReference;
};

type OperationLookup =
  | { status: "unknown" }
  | {
      status: "committed";
      scope: string;
      createdAt: string;
      result: WorkerSendCompleteResult;
    };

const INVALID_INPUT: WorkerSendCompleteError = {
  code: "invalid_request",
  message: "Check the form fields and try again.",
};
const INVALID_CONTEXT: WorkerSendCompleteError = {
  code: "invalid_context",
  message: "Your session, company or permissions changed. Reopen the form.",
};
const PAYLOAD_MISMATCH: WorkerSendCompleteError = {
  code: "payload_mismatch",
  message:
    "This save belongs to different details. Check the original save before starting a new one.",
};
const INTERNAL_ERROR: WorkerSendCompleteError = {
  code: "internal_error",
  message: "Something went wrong. Try again.",
};
const INVALID_RESPONSE: WorkerSendCompleteError = {
  code: "invalid_response",
  message:
    "The saved result could not be verified. Check the original save before trying again.",
};
const UNKNOWN_SAVE_MESSAGE =
  "The save could not be confirmed yet. Check again before retrying.";
const RECEIPT_UNKNOWN: WorkerSendCompleteError = {
  code: "receipt_unknown",
  message: UNKNOWN_SAVE_MESSAGE,
};
const LOOKUP_FAILED: WorkerSendCompleteError = {
  code: "lookup_failed",
  message: UNKNOWN_SAVE_MESSAGE,
};

function hasText(value: string, maxLength: number): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0
  );
}

function normalizeContext(
  value: WorkerSendCompleteContext | null,
): WorkerSendCompleteContext | null {
  if (!value || typeof value !== "object") return null;
  const role = parseUserRole(value.role);
  if (
    !role ||
    (role !== "staff" && role !== "super_admin") ||
    !Number.isSafeInteger(value.workRoleVersion) ||
    value.workRoleVersion < 0 ||
    (role === "staff" && value.workRoleVersion < 1) ||
    !hasText(value.userId, 64) ||
    !hasText(value.companyId, 64) ||
    !Number.isSafeInteger(value.permissionVersion) ||
    value.permissionVersion < 1 ||
    value.permissionVersion > 2_147_483_647
  )
    return null;
  return {
    userId: value.userId,
    companyId: value.companyId,
    permissionVersion: value.permissionVersion,
    role,
    workRoleVersion: value.workRoleVersion,
  };
}

// Identity only: a permission or role bump for the same user and company
// must not orphan a save.
function sameContext(
  left: WorkerSendCompleteContext,
  right: WorkerSendCompleteContext,
): boolean {
  return left.userId === right.userId && left.companyId === right.companyId;
}

function normalizeInput(input: unknown): WorkerSendCompleteInput | null {
  const parsed = workerSendCompleteSchema.safeParse(input);
  if (
    !parsed.success ||
    !Number.isSafeInteger(parsed.data.expectedRevision + 1)
  )
    return null;
  return freezeDeep(parsed.data);
}

function sameInput(
  left: WorkerSendCompleteInput,
  right: WorkerSendCompleteInput,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function createReference(): StockOperationReference | null {
  try {
    const parsed = stockOperationReferenceSchema.safeParse({
      id: randomId(),
      createdAt: new Date().toISOString(),
    });
    return parsed.success ? Object.freeze(parsed.data) : null;
  } catch {
    return null;
  }
}

function uncertainError(error: unknown): WorkerSendCompleteError {
  if (error instanceof ApiError)
    return { code: error.code, message: friendlyError(error) };
  return {
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function rejectionFromError(error: unknown): {
  reason: WorkerSendCompleteRejection;
  error: WorkerSendCompleteError;
  freshInputRequired?: true;
} {
  if (!(error instanceof ApiError))
    return { reason: "rejected", error: INTERNAL_ERROR };
  const failure = { code: error.code, message: friendlyError(error) };
  if (error.code === "job_work_conflict")
    return { reason: "conflict", error: failure, freshInputRequired: true };
  if (error.status === 400) return { reason: "validation", error: failure };
  if (error.status === 401) return { reason: "unauthorized", error: failure };
  if (error.status === 403) return { reason: "forbidden", error: failure };
  if (error.status === 426)
    return { reason: "update_required", error: failure };
  if (error.status === 429) return { reason: "rate_limited", error: failure };
  if (error.code === "operation_conflict")
    return { reason: "conflict", error: failure };
  if (error.code === "operation_expired")
    return { reason: "expired", error: failure };
  return { reason: "rejected", error: failure };
}

function freezeDeep<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value))
    return value;
  for (const child of Object.values(value)) freezeDeep(child);
  return Object.freeze(value);
}

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  return Number.isSafeInteger(time) && date.toISOString() === value;
}

function matchesResult(
  intent: Intent,
  result: WorkerSendCompleteResult,
): boolean {
  const { balance } = result;
  return (
    result.operationId === intent.reference.id &&
    balance.sendId === intent.input.sendId &&
    balance.revision === intent.input.expectedRevision + 1 &&
    balance.quantities.closed === true &&
    balance.closedAt !== null &&
    isCanonicalTimestamp(balance.closedAt) &&
    balance.physicalCompleteAt !== null &&
    isCanonicalTimestamp(balance.physicalCompleteAt)
  );
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function parseLookup(value: unknown): OperationLookup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.status === "unknown")
    return exactKeys(record, ["status"]) ? { status: "unknown" } : null;
  if (
    record.status !== "committed" ||
    !exactKeys(record, ["status", "scope", "createdAt", "result"]) ||
    typeof record.scope !== "string" ||
    typeof record.createdAt !== "string"
  )
    return null;
  const result = workerSendCompleteResultSchema.safeParse(record.result);
  return result.success
    ? {
        status: "committed",
        scope: record.scope,
        createdAt: record.createdAt,
        result: result.data,
      }
    : null;
}

function rejectionState(
  reason: WorkerSendCompleteRejection,
  error: WorkerSendCompleteError,
  freshInputRequired?: true,
): WorkerSendCompleteSaveState {
  return {
    status: "rejected",
    reason,
    error,
    ...(freshInputRequired ? { freshInputRequired } : {}),
  };
}

export class WorkerSendCompleteSaveController {
  private readonly readCurrentContext: () => WorkerSendCompleteContext | null;
  private intent: Intent | null = null;
  private state: WorkerSendCompleteSaveState = { status: "idle" };
  private active: Promise<WorkerSendCompleteSaveState> | null = null;
  private generation = 0;
  private disposed = false;
  private unresolvedPost = false;
  private retryBlocked: "conflict" | "expired" | null = null;

  constructor(options: WorkerSendCompleteSaveOptions) {
    this.readCurrentContext = options.readCurrentContext;
  }

  getState(): WorkerSendCompleteSaveState {
    if (!this.disposed && this.intent && !this.isContextCurrent(this.intent))
      return this.invalidateIntent();
    return this.state;
  }

  submit(input: WorkerSendCompleteInput): Promise<WorkerSendCompleteSaveState> {
    if (this.disposed) return Promise.resolve(this.state);

    const current = this.currentContext();
    if (!current)
      return Promise.resolve(
        this.intent
          ? this.invalidateIntent()
          : this.reject("invalid_context", INVALID_CONTEXT),
      );
    if (this.intent && !sameContext(current, this.intent.context))
      return Promise.resolve(this.invalidateIntent());

    const normalized = normalizeInput(input);
    if (!normalized)
      return Promise.resolve(
        this.intent
          ? rejectionState("invalid_input", INVALID_INPUT)
          : this.reject("invalid_input", INVALID_INPUT),
      );

    if (this.intent) {
      if (!sameInput(normalized, this.intent.input))
        return Promise.resolve(
          rejectionState("payload_mismatch", PAYLOAD_MISMATCH),
        );
      if (this.active) return this.active;
      return Promise.resolve(this.state);
    }

    if (normalized.companyId !== current.companyId)
      return Promise.resolve(this.reject("invalid_context", INVALID_CONTEXT));

    const reference = createReference();
    if (!reference)
      return Promise.resolve(this.reject("rejected", INTERNAL_ERROR));

    this.intent = freezeDeep({
      context: { ...current },
      input: normalized,
      reference,
    });
    return this.runPost();
  }

  retry(): Promise<WorkerSendCompleteSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.active) return this.active;
    if (this.state.status !== "uncertain" || this.retryBlocked !== null)
      return Promise.resolve(this.state);
    return this.runPost();
  }

  check(): Promise<WorkerSendCompleteSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.active) return this.active;
    if (this.state.status !== "uncertain") return Promise.resolve(this.state);
    return this.runCheck(intent);
  }

  invalidate(): void {
    this.invalidateIntent();
  }

  dispose(): void {
    this.invalidateIntent();
  }

  private currentContext(): WorkerSendCompleteContext | null {
    try {
      return normalizeContext(this.readCurrentContext());
    } catch {
      return null;
    }
  }

  private isContextCurrent(intent: Intent): boolean {
    const current = this.currentContext();
    return current !== null && sameContext(current, intent.context);
  }

  private isCurrent(intent: Intent, generation: number): boolean {
    return (
      !this.disposed &&
      generation === this.generation &&
      this.intent === intent &&
      this.isContextCurrent(intent)
    );
  }

  private stale(generation: number): WorkerSendCompleteSaveState {
    if (!this.disposed && generation === this.generation)
      return this.invalidateIntent();
    return this.state;
  }

  private invalidateIntent(): WorkerSendCompleteSaveState {
    if (this.disposed) return this.state;
    this.disposed = true;
    this.intent = null;
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.generation += 1;
    this.state = { status: "invalidated" };
    return this.state;
  }

  private reject(
    reason: WorkerSendCompleteRejection,
    error: WorkerSendCompleteError,
    freshInputRequired?: true,
  ): WorkerSendCompleteSaveState {
    this.state = rejectionState(reason, error, freshInputRequired);
    return this.state;
  }

  private uncertain(
    error: WorkerSendCompleteError,
  ): WorkerSendCompleteSaveState {
    this.state = {
      status: "uncertain",
      error,
      ...(this.retryBlocked ? { retryBlocked: this.retryBlocked } : {}),
    };
    return this.state;
  }

  private commit(
    result: WorkerSendCompleteResult,
  ): WorkerSendCompleteSaveState {
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.state = { status: "committed", result: freezeDeep(result) };
    return this.state;
  }

  private runPost(): Promise<WorkerSendCompleteSaveState> {
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    const generation = this.generation;
    this.state = { status: "saving" };
    return this.track(this.performPost(intent, generation));
  }

  private runCheck(intent: Intent): Promise<WorkerSendCompleteSaveState> {
    const generation = this.generation;
    return this.track(this.reconcile(intent, generation));
  }

  private track(
    task: Promise<WorkerSendCompleteSaveState>,
  ): Promise<WorkerSendCompleteSaveState> {
    let tracked: Promise<WorkerSendCompleteSaveState>;
    tracked = task.finally(() => {
      if (this.active === tracked) this.active = null;
    });
    this.active = tracked;
    return tracked;
  }

  private async performPost(
    intent: Intent,
    generation: number,
  ): Promise<WorkerSendCompleteSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    let body: unknown;
    try {
      body = await api<unknown>("/job-work/complete", {
        method: "POST",
        body: intent.input,
        operation: intent.reference,
      });
    } catch (error) {
      if (!this.isCurrent(intent, generation)) return this.stale(generation);
      if (isUncertainSaveError(error)) {
        this.unresolvedPost = true;
        return this.uncertain(uncertainError(error));
      }

      const rejection = rejectionFromError(error);
      if (rejection.error.code === "operation_conflict") {
        this.retryBlocked = "conflict";
        this.unresolvedPost = true;
        return this.reconcile(intent, generation);
      }
      if (rejection.error.code === "operation_expired") {
        this.retryBlocked = "expired";
        this.unresolvedPost = true;
        return this.reconcile(intent, generation);
      }
      if (rejection.freshInputRequired)
        return this.reject(
          rejection.reason,
          rejection.error,
          rejection.freshInputRequired,
        );
      // A rejected retry says nothing about an earlier lost acknowledgement.
      if (this.unresolvedPost) return this.reconcile(intent, generation);
      // A definitive rejection wrote nothing, so the next submit starts a
      // new intent instead of staying stuck on this reference.
      const rejected = this.reject(rejection.reason, rejection.error);
      this.intent = null;
      return rejected;
    }

    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = workerSendCompleteResultSchema.safeParse(body);
    if (parsed.success && matchesResult(intent, parsed.data))
      return this.commit(parsed.data);
    this.unresolvedPost = true;
    return this.uncertain(INVALID_RESPONSE);
  }

  private async reconcile(
    intent: Intent,
    generation: number,
  ): Promise<WorkerSendCompleteSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    this.state = { status: "checking" };
    let body: unknown;
    try {
      body = await api<unknown>(
        `/job-work/operations/${encodeURIComponent(intent.reference.id)}`,
      );
    } catch {
      if (!this.isCurrent(intent, generation)) return this.stale(generation);
      return this.uncertain(LOOKUP_FAILED);
    }
    if (!this.isCurrent(intent, generation)) return this.stale(generation);

    const parsed = parseLookup(body);
    if (!parsed) return this.uncertain(INVALID_RESPONSE);
    if (parsed.status === "unknown") return this.uncertain(RECEIPT_UNKNOWN);
    if (
      parsed.scope !== WORKER_SEND_COMPLETE_SCOPE ||
      parsed.createdAt !== intent.reference.createdAt ||
      !matchesResult(intent, parsed.result)
    )
      return this.uncertain(INVALID_RESPONSE);
    return this.commit(parsed.result);
  }
}
