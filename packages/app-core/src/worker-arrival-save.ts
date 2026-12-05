import {
  WORKER_ARRIVAL_CREATE_SCOPE,
  WORKER_ARRIVAL_UPDATE_SCOPE,
} from "@kataria-syntex/shared/worker-arrival-core";
import {
  workerArrivalCreateSchema,
  workerArrivalSaveResultSchema,
  workerArrivalUpdateSchema,
  type WorkerArrivalInput,
  type WorkerArrivalSaveResult,
  type WorkerArrivalUpdateInput,
} from "@kataria-syntex/shared/worker-arrival";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { isUncertainSaveError } from "./save-outcome-save";
import { friendlyError } from "./errors";
import { randomId } from "./id";
import type { RawCreateSaveContext } from "./raw-create-save";

export type WorkerArrivalSaveContext = RawCreateSaveContext;
type WorkerArrivalSaveKind = "create" | "update";

type WorkerArrivalSaveError = { code: string; message: string };

type WorkerArrivalSaveRejection =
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

type WorkerArrivalSaveState =
  | { status: "idle" | "invalidated" }
  | { status: "saving" | "checking"; kind: WorkerArrivalSaveKind }
  | {
      status: "uncertain";
      error: WorkerArrivalSaveError;
      retryBlocked?: "conflict" | "expired";
    }
  | {
      status: "committed";
      kind: WorkerArrivalSaveKind;
      /** Saved-operation proof only. Reload the current arrival and balances for display. */
      result: WorkerArrivalSaveResult;
    }
  | {
      status: "rejected";
      reason: WorkerArrivalSaveRejection;
      error: WorkerArrivalSaveError;
      /** Reload the arrival and start a new form before saving again. */
      freshInputRequired?: true;
    };

type WorkerArrivalSaveOptions = {
  /** Return a context only while job_work.manage is currently permitted. */
  readCurrentContext: () => WorkerArrivalSaveContext | null;
};

type SaveBody =
  | { kind: "create"; input: WorkerArrivalInput }
  | { kind: "update"; input: WorkerArrivalUpdateInput };

type Intent = {
  kind: WorkerArrivalSaveKind;
  context: WorkerArrivalSaveContext;
  body: SaveBody;
  reference: StockOperationReference;
};

type OperationLookup =
  | { status: "unknown" }
  | {
      status: "committed";
      scope: string;
      createdAt: string;
      result: WorkerArrivalSaveResult;
    };

const INVALID_INPUT: WorkerArrivalSaveError = {
  code: "invalid_request",
  message: "Check the form fields and try again.",
};
const INVALID_CONTEXT: WorkerArrivalSaveError = {
  code: "invalid_context",
  message: "Your session, company or permissions changed. Reopen the form.",
};
const PAYLOAD_MISMATCH: WorkerArrivalSaveError = {
  code: "payload_mismatch",
  message:
    "This save belongs to different details. Check the original save before starting a new one.",
};
const INTERNAL_ERROR: WorkerArrivalSaveError = {
  code: "internal_error",
  message: "Something went wrong. Try again.",
};
const INVALID_RESPONSE: WorkerArrivalSaveError = {
  code: "invalid_response",
  message:
    "The saved result could not be verified. Check the original save before trying again.",
};
const UNKNOWN_SAVE_MESSAGE =
  "The save could not be confirmed yet. Check again before retrying.";
const RECEIPT_UNKNOWN: WorkerArrivalSaveError = {
  code: "receipt_unknown",
  message: UNKNOWN_SAVE_MESSAGE,
};
const LOOKUP_FAILED: WorkerArrivalSaveError = {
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
  value: WorkerArrivalSaveContext | null,
): WorkerArrivalSaveContext | null {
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

function sameContext(
  left: WorkerArrivalSaveContext,
  right: WorkerArrivalSaveContext,
): boolean {
  return (
    left.userId === right.userId &&
    left.companyId === right.companyId &&
    left.permissionVersion === right.permissionVersion &&
    left.role === right.role &&
    left.workRoleVersion === right.workRoleVersion
  );
}

function normalizeBody(
  kind: WorkerArrivalSaveKind,
  input: unknown,
): SaveBody | null {
  if (kind === "create") {
    const parsed = workerArrivalCreateSchema.safeParse(input);
    return parsed.success
      ? (freezeDeep({ kind, input: parsed.data }) as SaveBody)
      : null;
  }
  if (kind !== "update") return null;
  const parsed = workerArrivalUpdateSchema.safeParse(input);
  if (
    !parsed.success ||
    !Number.isSafeInteger(parsed.data.expectedRevision + 1)
  )
    return null;
  return freezeDeep({ kind, input: parsed.data });
}

function sameBody(left: SaveBody, right: SaveBody): boolean {
  return (
    left.kind === right.kind && JSON.stringify(left) === JSON.stringify(right)
  );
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

function arrivalFor(body: SaveBody): WorkerArrivalInput {
  return body.kind === "create" ? body.input : body.input.arrival;
}

function companyFor(body: SaveBody): string {
  return arrivalFor(body).companyId;
}

function pathFor(intent: Intent): string {
  return intent.body.kind === "create"
    ? "/job-work/arrivals"
    : `/job-work/arrivals/${encodeURIComponent(intent.body.input.arrival.id)}`;
}

function methodFor(intent: Intent): "POST" | "PUT" {
  return intent.kind === "create" ? "POST" : "PUT";
}

function scopeFor(kind: WorkerArrivalSaveKind): string {
  return kind === "create"
    ? WORKER_ARRIVAL_CREATE_SCOPE
    : WORKER_ARRIVAL_UPDATE_SCOPE;
}

function uncertainError(error: unknown): WorkerArrivalSaveError {
  if (error instanceof ApiError)
    return { code: error.code, message: friendlyError(error) };
  return {
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function rejectionFromError(error: unknown): {
  reason: WorkerArrivalSaveRejection;
  error: WorkerArrivalSaveError;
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

function matchesResult(
  intent: Intent,
  result: WorkerArrivalSaveResult,
): boolean {
  const arrival = arrivalFor(intent.body);
  const expectedRevision =
    intent.body.kind === "create" ? 1 : intent.body.input.expectedRevision + 1;
  const actor =
    intent.kind === "create"
      ? result.record.createdBy
      : result.record.updatedBy;
  return (
    result.operationId === intent.reference.id &&
    actor === intent.context.userId &&
    result.record.revision === expectedRevision &&
    result.record.arrival.companyId === intent.context.companyId &&
    JSON.stringify(result.record.arrival) === JSON.stringify(arrival)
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
  const result = workerArrivalSaveResultSchema.safeParse(record.result);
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
  reason: WorkerArrivalSaveRejection,
  error: WorkerArrivalSaveError,
  freshInputRequired?: true,
): WorkerArrivalSaveState {
  return {
    status: "rejected",
    reason,
    error,
    ...(freshInputRequired ? { freshInputRequired } : {}),
  };
}

export class WorkerArrivalSaveController {
  private readonly readCurrentContext: () => WorkerArrivalSaveContext | null;
  private intent: Intent | null = null;
  private state: WorkerArrivalSaveState = { status: "idle" };
  private active: Promise<WorkerArrivalSaveState> | null = null;
  private generation = 0;
  private disposed = false;
  private unresolvedPost = false;
  private retryBlocked: "conflict" | "expired" | null = null;

  constructor(options: WorkerArrivalSaveOptions) {
    this.readCurrentContext = options.readCurrentContext;
  }

  getState(): WorkerArrivalSaveState {
    if (!this.disposed && this.intent && !this.isContextCurrent(this.intent))
      return this.invalidateIntent();
    return this.state;
  }

  submit(
    kind: "create",
    input: WorkerArrivalInput,
  ): Promise<WorkerArrivalSaveState>;
  submit(
    kind: "update",
    input: WorkerArrivalUpdateInput,
  ): Promise<WorkerArrivalSaveState>;
  submit(
    kind: WorkerArrivalSaveKind,
    input: WorkerArrivalInput | WorkerArrivalUpdateInput,
  ): Promise<WorkerArrivalSaveState>;
  submit(
    kind: WorkerArrivalSaveKind,
    input: WorkerArrivalInput | WorkerArrivalUpdateInput,
  ): Promise<WorkerArrivalSaveState> {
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

    const body = normalizeBody(kind, input);
    if (!body)
      return Promise.resolve(
        this.intent
          ? rejectionState("invalid_input", INVALID_INPUT)
          : this.reject("invalid_input", INVALID_INPUT),
      );

    if (this.intent) {
      if (!sameBody(body, this.intent.body))
        return Promise.resolve(
          rejectionState("payload_mismatch", PAYLOAD_MISMATCH),
        );
      if (this.active) return this.active;
      return Promise.resolve(this.state);
    }

    if (companyFor(body) !== current.companyId)
      return Promise.resolve(this.reject("invalid_context", INVALID_CONTEXT));

    const reference = createReference();
    if (!reference)
      return Promise.resolve(this.reject("rejected", INTERNAL_ERROR));

    this.intent = freezeDeep({
      kind,
      context: { ...current },
      body,
      reference,
    });
    return this.runPost();
  }

  check(): Promise<WorkerArrivalSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.active) return this.active;
    if (this.state.status !== "uncertain") return Promise.resolve(this.state);
    return this.runCheck(intent);
  }

  retry(): Promise<WorkerArrivalSaveState> {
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

  invalidate(): void {
    this.invalidateIntent();
  }

  dispose(): void {
    this.invalidateIntent();
  }

  private currentContext(): WorkerArrivalSaveContext | null {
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

  private stale(generation: number): WorkerArrivalSaveState {
    if (!this.disposed && generation === this.generation)
      return this.invalidateIntent();
    return this.state;
  }

  private invalidateIntent(): WorkerArrivalSaveState {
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
    reason: WorkerArrivalSaveRejection,
    error: WorkerArrivalSaveError,
    freshInputRequired?: true,
  ): WorkerArrivalSaveState {
    this.state = rejectionState(reason, error, freshInputRequired);
    return this.state;
  }

  private uncertain(error: WorkerArrivalSaveError): WorkerArrivalSaveState {
    this.state = {
      status: "uncertain",
      error,
      ...(this.retryBlocked ? { retryBlocked: this.retryBlocked } : {}),
    };
    return this.state;
  }

  private commit(
    intent: Intent,
    result: WorkerArrivalSaveResult,
  ): WorkerArrivalSaveState {
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.state = {
      status: "committed",
      kind: intent.kind,
      result: freezeDeep(result),
    };
    return this.state;
  }

  private runPost(): Promise<WorkerArrivalSaveState> {
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    const generation = this.generation;
    this.state = { status: "saving", kind: intent.kind };
    return this.track(this.performPost(intent, generation));
  }

  private runCheck(intent: Intent): Promise<WorkerArrivalSaveState> {
    const generation = this.generation;
    return this.track(this.reconcile(intent, generation));
  }

  private track(
    task: Promise<WorkerArrivalSaveState>,
  ): Promise<WorkerArrivalSaveState> {
    let tracked: Promise<WorkerArrivalSaveState>;
    tracked = task.finally(() => {
      if (this.active === tracked) this.active = null;
    });
    this.active = tracked;
    return tracked;
  }

  private async performPost(
    intent: Intent,
    generation: number,
  ): Promise<WorkerArrivalSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    let body: unknown;
    try {
      body = await api<unknown>(pathFor(intent), {
        method: methodFor(intent),
        body: intent.body.input,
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
      const rejected = this.reject(rejection.reason, rejection.error);
      this.intent = null;
      return rejected;
    }

    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = workerArrivalSaveResultSchema.safeParse(body);
    if (parsed.success && matchesResult(intent, parsed.data))
      return this.commit(intent, parsed.data);
    this.unresolvedPost = true;
    return this.uncertain(INVALID_RESPONSE);
  }

  private async reconcile(
    intent: Intent,
    generation: number,
  ): Promise<WorkerArrivalSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    this.state = { status: "checking", kind: intent.kind };
    let body: unknown;
    try {
      body = await api<unknown>(
        `/job-work/arrivals/operations/${encodeURIComponent(intent.reference.id)}`,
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
      parsed.scope !== scopeFor(intent.kind) ||
      parsed.createdAt !== intent.reference.createdAt ||
      !matchesResult(intent, parsed.result)
    )
      return this.uncertain(INVALID_RESPONSE);
    return this.commit(intent, parsed.result);
  }
}
