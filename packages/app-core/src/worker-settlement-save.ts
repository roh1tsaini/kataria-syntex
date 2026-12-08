import { WORKER_SHORTAGE_SETTLEMENT_SCOPE } from "@kataria-syntex/shared/worker-reconciliation-core";
import {
  workerMonthlySettlementActionSchema,
  workerMonthlySettlementResultSchema,
  type WorkerMonthlySettlementAction,
  type WorkerMonthlySettlementResult,
} from "@kataria-syntex/shared/worker-reconciliation";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { friendlyError } from "./errors";
import { randomId } from "./id";
import type { RawCreateSaveContext } from "./raw-create-save";
import { isUncertainSaveError } from "./save-outcome-save";

export type WorkerSettlementSaveContext = RawCreateSaveContext;
export type WorkerSettlementSaveError = { code: string; message: string };

type RejectionReason =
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

export type WorkerSettlementSaveState =
  | { status: "idle" | "invalidated" }
  | { status: "saving" | "checking" }
  | {
      status: "uncertain";
      error: WorkerSettlementSaveError;
      retryBlocked?: "conflict" | "expired";
    }
  | {
      status: "committed";
      result: WorkerMonthlySettlementResult;
    }
  | {
      status: "rejected";
      reason: RejectionReason;
      error: WorkerSettlementSaveError;
      freshInputRequired?: true;
    };

type Intent = {
  context: WorkerSettlementSaveContext;
  input: WorkerMonthlySettlementAction;
  reference: StockOperationReference;
};

type OperationLookup =
  | { status: "unknown" }
  | {
      status: "committed";
      scope: string;
      createdAt: string;
      result: WorkerMonthlySettlementResult;
    };

const INVALID_INPUT: WorkerSettlementSaveError = {
  code: "invalid_request",
  message: "Check the form fields and try again.",
};
const INVALID_CONTEXT: WorkerSettlementSaveError = {
  code: "invalid_context",
  message: "Your session, company or permissions changed. Reopen the form.",
};
const PAYLOAD_MISMATCH: WorkerSettlementSaveError = {
  code: "payload_mismatch",
  message:
    "This settlement belongs to different details. Check the original save before starting a new one.",
};
const INTERNAL_ERROR: WorkerSettlementSaveError = {
  code: "internal_error",
  message: "Something went wrong. Try again.",
};
const INVALID_RESPONSE: WorkerSettlementSaveError = {
  code: "invalid_response",
  message:
    "The saved settlement could not be verified. Refresh the reconciliation before trying again.",
};
const UNKNOWN_SAVE_MESSAGE =
  "The settlement could not be confirmed yet. Check again before retrying.";
const RECEIPT_UNKNOWN: WorkerSettlementSaveError = {
  code: "receipt_unknown",
  message: UNKNOWN_SAVE_MESSAGE,
};
const LOOKUP_FAILED: WorkerSettlementSaveError = {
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
  value: WorkerSettlementSaveContext | null,
): WorkerSettlementSaveContext | null {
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
    typeof value.permissionVersion !== "number" ||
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
  left: WorkerSettlementSaveContext,
  right: WorkerSettlementSaveContext,
): boolean {
  return left.userId === right.userId && left.companyId === right.companyId;
}

function normalizeInput(value: unknown): WorkerMonthlySettlementAction | null {
  const parsed = workerMonthlySettlementActionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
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

function uncertainError(error: unknown): WorkerSettlementSaveError {
  if (error instanceof ApiError)
    return { code: error.code, message: friendlyError(error) };
  return {
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function rejectionFromError(error: unknown): {
  reason: RejectionReason;
  error: WorkerSettlementSaveError;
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

function matchesResult(
  intent: Intent,
  result: WorkerMonthlySettlementResult,
): boolean {
  const expectedRevision =
    intent.input.kind === "settle" ? 1 : intent.input.expectedRevision + 1;
  const targetId =
    intent.input.kind === "settle"
      ? intent.input.id
      : intent.input.settlementId;
  return (
    result.operationId === intent.reference.id &&
    result.settlement.id === targetId &&
    result.settlement.companyId === intent.input.companyId &&
    result.settlement.workerId === intent.input.workerId &&
    result.settlement.revision === expectedRevision
  );
}

function parseLookup(value: unknown): OperationLookup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.status === "unknown") return { status: "unknown" };
  if (
    record.status !== "committed" ||
    typeof record.scope !== "string" ||
    typeof record.createdAt !== "string"
  )
    return null;
  const parsed = workerMonthlySettlementResultSchema.safeParse(record.result);
  return parsed.success
    ? {
        status: "committed",
        scope: record.scope,
        createdAt: record.createdAt,
        result: parsed.data,
      }
    : null;
}

function rejectionState(
  reason: RejectionReason,
  error: WorkerSettlementSaveError,
  freshInputRequired?: true,
): WorkerSettlementSaveState {
  return {
    status: "rejected",
    reason,
    error,
    ...(freshInputRequired ? { freshInputRequired } : {}),
  };
}

export class WorkerSettlementSaveController {
  private readonly readCurrentContext: () => WorkerSettlementSaveContext | null;
  private intent: Intent | null = null;
  private state: WorkerSettlementSaveState = { status: "idle" };
  private active: Promise<WorkerSettlementSaveState> | null = null;
  private generation = 0;
  private disposed = false;
  private unresolvedPost = false;
  private retryBlocked: "conflict" | "expired" | null = null;

  constructor(options: {
    readCurrentContext: () => WorkerSettlementSaveContext | null;
  }) {
    this.readCurrentContext = options.readCurrentContext;
  }

  submit(rawInput: unknown): Promise<WorkerSettlementSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const input = normalizeInput(rawInput);
    const context = normalizeContext(this.readCurrentContext());
    if (!input)
      return Promise.resolve(this.reject("invalid_input", INVALID_INPUT));
    if (!context || input.companyId !== context.companyId)
      return Promise.resolve(this.reject("invalid_context", INVALID_CONTEXT));

    if (this.intent) {
      if (!sameContext(this.intent.context, context))
        return Promise.resolve(this.invalidateIntent());
      if (JSON.stringify(this.intent.input) !== JSON.stringify(input))
        return Promise.resolve(
          rejectionState("payload_mismatch", PAYLOAD_MISMATCH),
        );
      if (this.active) return this.active;
      if (this.state.status === "committed") return Promise.resolve(this.state);
      if (this.state.status === "rejected" && this.state.freshInputRequired)
        return Promise.resolve(this.state);
      return this.state.status === "checking" || this.retryBlocked
        ? this.runCheck(this.intent)
        : this.runPost();
    }

    const reference = createReference();
    if (!reference)
      return Promise.resolve(this.reject("rejected", INTERNAL_ERROR));
    this.generation += 1;
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.intent = { context, input, reference };
    return this.runPost();
  }

  /** Reads the original save's outcome without sending it again. */
  check(): Promise<WorkerSettlementSaveState> {
    if (this.disposed || !this.intent) return Promise.resolve(this.state);
    if (this.active) return this.active;
    if (this.state.status !== "uncertain") return Promise.resolve(this.state);
    return this.runCheck(this.intent);
  }

  retry(): Promise<WorkerSettlementSaveState> {
    if (this.disposed || !this.intent) return Promise.resolve(this.state);
    if (this.active) return this.active;
    if (this.state.status === "rejected" && this.state.freshInputRequired)
      return Promise.resolve(this.state);
    return this.retryBlocked ? this.runCheck(this.intent) : this.runPost();
  }

  reset(): void {
    this.generation += 1;
    this.intent = null;
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.state = { status: "idle" };
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.intent = null;
  }

  private isCurrent(intent: Intent, generation: number): boolean {
    if (
      this.disposed ||
      this.generation !== generation ||
      this.intent !== intent
    )
      return false;
    const context = normalizeContext(this.readCurrentContext());
    return context !== null && sameContext(context, intent.context);
  }

  private invalidateIntent(): WorkerSettlementSaveState {
    this.generation += 1;
    this.intent = null;
    this.state = { status: "invalidated" };
    return this.state;
  }

  private stale(generation: number): WorkerSettlementSaveState {
    if (!this.disposed && this.generation === generation)
      return this.invalidateIntent();
    return this.state;
  }

  private reject(
    reason: RejectionReason,
    error: WorkerSettlementSaveError,
    freshInputRequired?: true,
  ): WorkerSettlementSaveState {
    this.state = rejectionState(reason, error, freshInputRequired);
    return this.state;
  }

  private uncertain(
    error: WorkerSettlementSaveError,
  ): WorkerSettlementSaveState {
    this.state = {
      status: "uncertain",
      error,
      ...(this.retryBlocked ? { retryBlocked: this.retryBlocked } : {}),
    };
    return this.state;
  }

  private commit(
    result: WorkerMonthlySettlementResult,
  ): WorkerSettlementSaveState {
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.intent = null;
    this.state = { status: "committed", result };
    return this.state;
  }

  private runPost(): Promise<WorkerSettlementSaveState> {
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    const generation = this.generation;
    this.state = { status: "saving" };
    return this.track(this.performPost(intent, generation));
  }

  private runCheck(intent: Intent): Promise<WorkerSettlementSaveState> {
    const generation = this.generation;
    return this.track(this.reconcile(intent, generation));
  }

  private track(
    task: Promise<WorkerSettlementSaveState>,
  ): Promise<WorkerSettlementSaveState> {
    let tracked: Promise<WorkerSettlementSaveState>;
    tracked = task.finally(() => {
      if (this.active === tracked) this.active = null;
    });
    this.active = tracked;
    return tracked;
  }

  private async performPost(
    intent: Intent,
    generation: number,
  ): Promise<WorkerSettlementSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    let body: unknown;
    try {
      body = await api<unknown>("/job-work/reconciliation/settlements", {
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
      if (this.unresolvedPost) return this.reconcile(intent, generation);
      this.intent = null;
      return this.reject(rejection.reason, rejection.error);
    }
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = workerMonthlySettlementResultSchema.safeParse(body);
    if (parsed.success && matchesResult(intent, parsed.data))
      return this.commit(parsed.data);
    this.unresolvedPost = true;
    return this.uncertain(INVALID_RESPONSE);
  }

  private async reconcile(
    intent: Intent,
    generation: number,
  ): Promise<WorkerSettlementSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    this.state = { status: "checking" };
    let body: unknown;
    try {
      body = await api<unknown>(
        `/job-work/reconciliation/settlements/operations/${encodeURIComponent(intent.reference.id)}`,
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
      parsed.scope !== WORKER_SHORTAGE_SETTLEMENT_SCOPE ||
      parsed.createdAt !== intent.reference.createdAt ||
      !matchesResult(intent, parsed.result)
    )
      return this.uncertain(INVALID_RESPONSE);
    return this.commit(parsed.result);
  }
}
