import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
} from "@kataria-syntex/shared/raw-stock-operation-core";
import {
  rawStockActionLookupSchema,
  rawStockActionResultSchema,
  type RawStockActionResult,
} from "@kataria-syntex/shared/raw-stock-operation";
import {
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
  type RawStockPhysicalCheckInput,
  type RawStockWeightCorrectionInput,
} from "@kataria-syntex/shared/raw-stock";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { isUncertainSaveError } from "./save-outcome-save";
import { friendlyError } from "./errors";
import { randomId } from "./id";
import type { RawCreateSaveContext } from "./raw-create-save";

export type RawStockSaveContext = RawCreateSaveContext;

type RawStockSaveKind = "physical-check" | "weight-correction";
type RawStockSaveInput =
  RawStockPhysicalCheckInput | RawStockWeightCorrectionInput;

type RawStockSaveError = { code: string; message: string };

type RawStockSaveRejection =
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
  | "stale"
  | "rejected";

export type RawStockSaveState =
  | { status: "idle" | "invalidated" }
  | { status: "saving" | "checking"; kind: RawStockSaveKind }
  | {
      status: "uncertain";
      error: RawStockSaveError;
      retryBlocked?: "conflict" | "expired";
    }
  | {
      status: "committed";
      kind: RawStockSaveKind;
      /** Saved-operation proof; reload current stock before showing a balance. */
      result: RawStockActionResult;
    }
  | {
      status: "rejected";
      reason: RawStockSaveRejection;
      error: RawStockSaveError;
      /** Build a fresh form; discard a stale physical-check quantity. */
      freshInputRequired?: true;
    };

type RawStockSaveOptions = {
  entryId: string;
  readCurrentContext: () => RawStockSaveContext | null;
};

type RawStockSaveBody =
  | { kind: "physical-check"; input: RawStockPhysicalCheckInput }
  | { kind: "weight-correction"; input: RawStockWeightCorrectionInput };

type Intent = {
  kind: RawStockSaveKind;
  entryId: string;
  context: RawStockSaveContext;
  body: RawStockSaveBody;
  reference: StockOperationReference;
};

function clientError(code: string, message: string): RawStockSaveError {
  return { code, message };
}

const INVALID_INPUT = clientError(
  "invalid_request",
  "Check the form fields and try again.",
);
const INVALID_CONTEXT = clientError(
  "invalid_context",
  "Your session, company or permissions changed. Reopen the form.",
);
const PAYLOAD_MISMATCH = clientError(
  "payload_mismatch",
  "This save belongs to different details. Check the original save before starting a new one.",
);
const INTERNAL_ERROR = clientError(
  "internal_error",
  "Something went wrong. Try again.",
);
const INVALID_RESPONSE = clientError(
  "invalid_response",
  "The saved result could not be verified. Check the original save before trying again.",
);
const UNKNOWN_SAVE_MESSAGE =
  "The save could not be confirmed yet. Check again before retrying.";
const RECEIPT_UNKNOWN = clientError("receipt_unknown", UNKNOWN_SAVE_MESSAGE);
const LOOKUP_FAILED = clientError("lookup_failed", UNKNOWN_SAVE_MESSAGE);

function normalizeContext(
  value: RawStockSaveContext | null,
): RawStockSaveContext | null {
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

function hasText(value: string, maxLength: number): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0
  );
}

// Identity only: a permission or role bump for the same user and company
// must not orphan a save.
function sameContext(
  left: RawStockSaveContext,
  right: RawStockSaveContext,
): boolean {
  return left.userId === right.userId && left.companyId === right.companyId;
}

function normalizeEntryId(value: string): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= 64 ? normalized : null;
}

function normalizeBody(
  kind: RawStockSaveKind,
  input: unknown,
): RawStockSaveBody | null {
  if (kind === "physical-check") {
    const parsed = rawStockPhysicalCheckInputSchema.safeParse(input);
    return parsed.success
      ? Object.freeze({ kind, input: Object.freeze(parsed.data) })
      : null;
  }
  if (kind !== "weight-correction") return null;
  const parsed = rawStockWeightCorrectionInputSchema.safeParse(input);
  return parsed.success
    ? Object.freeze({ kind, input: Object.freeze(parsed.data) })
    : null;
}

function sameBody(left: RawStockSaveBody, right: RawStockSaveBody): boolean {
  return (
    left.kind === right.kind &&
    JSON.stringify(left.input) === JSON.stringify(right.input)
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

function pathFor(intent: Intent): string {
  const action =
    intent.kind === "physical-check" ? "physical-check" : "weight-correction";
  // The intent context already proved this company; send it so the server
  // enforces the same scope instead of trusting the entry id alone.
  return `/raw-material/${encodeURIComponent(intent.entryId)}/${action}?company=${encodeURIComponent(intent.context.companyId)}`;
}

function uncertainError(error: unknown): RawStockSaveError {
  if (error instanceof ApiError)
    return { code: error.code, message: friendlyError(error) };
  return {
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function rejectionFromError(error: unknown): {
  reason: RawStockSaveRejection;
  error: RawStockSaveError;
  freshInputRequired?: true;
} {
  if (!(error instanceof ApiError))
    return { reason: "rejected", error: INTERNAL_ERROR };
  const failure = { code: error.code, message: friendlyError(error) };
  if (error.code === "stock_revision_conflict")
    return { reason: "stale", error: failure, freshInputRequired: true };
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

function matchesResult(intent: Intent, result: RawStockActionResult): boolean {
  const expectedRevision = intent.body.input.expectedRevision + 1;
  if (
    !Number.isSafeInteger(expectedRevision) ||
    result.entryId !== intent.entryId ||
    result.record.userId !== intent.context.userId ||
    result.record.kind !== intent.kind.replace("-", "_") ||
    result.stock.stockRevision !== expectedRevision ||
    result.record.stockRevision !== result.stock.stockRevision
  )
    return false;

  if (intent.body.kind === "physical-check") {
    if (result.record.evidence.kind !== "physical_check") return false;
    const evidence = result.record.evidence;
    const check = result.stock.latestCheck;
    return (
      evidence.remainingKg === intent.body.input.remainingKg &&
      check !== null &&
      check.id === result.record.id &&
      check.remainingKg === evidence.remainingKg &&
      check.allocatedKgAtCheck === evidence.allocatedKgAtCheck &&
      check.stockRevision === result.record.stockRevision &&
      check.userId === result.record.userId &&
      check.at === result.record.at &&
      result.stock.allocatedKg === evidence.allocatedKgAtCheck
    );
  }

  if (result.record.evidence.kind !== "weight_correction") return false;
  const { after, reason } = result.record.evidence;
  const input = intent.body.input;
  return (
    after.netKg === input.netKg &&
    after.grossKg === input.grossKg &&
    after.tareKg === input.tareKg &&
    reason === input.reason &&
    result.stock.receiptKg === input.netKg
  );
}

function rejectionState(
  reason: RawStockSaveRejection,
  error: RawStockSaveError,
  freshInputRequired?: true,
): RawStockSaveState {
  return {
    status: "rejected",
    reason,
    error,
    ...(freshInputRequired ? { freshInputRequired } : {}),
  };
}

export class RawStockSaveController {
  private readonly readCurrentContext: () => RawStockSaveContext | null;
  private readonly entryId: string | null;
  private intent: Intent | null = null;
  private state: RawStockSaveState = { status: "idle" };
  private active: Promise<RawStockSaveState> | null = null;
  private generation = 0;
  private disposed = false;
  private unresolvedPost = false;
  private retryBlocked: "conflict" | "expired" | null = null;

  constructor(options: RawStockSaveOptions) {
    this.entryId = normalizeEntryId(options.entryId);
    this.readCurrentContext = options.readCurrentContext;
  }

  getState(): RawStockSaveState {
    if (!this.disposed && this.intent && !this.isContextCurrent(this.intent))
      return this.invalidateIntent();
    return this.state;
  }

  submit(
    kind: "physical-check",
    input: RawStockPhysicalCheckInput,
  ): Promise<RawStockSaveState>;
  submit(
    kind: "weight-correction",
    input: RawStockWeightCorrectionInput,
  ): Promise<RawStockSaveState>;
  submit(
    kind: RawStockSaveKind,
    input: RawStockSaveInput,
  ): Promise<RawStockSaveState>;
  submit(
    kind: RawStockSaveKind,
    input: RawStockSaveInput,
  ): Promise<RawStockSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    if (this.entryId === null)
      return Promise.resolve(
        this.intent
          ? rejectionState("invalid_input", INVALID_INPUT)
          : this.reject("invalid_input", INVALID_INPUT),
      );

    const current = this.currentContext();
    if (!current) {
      return Promise.resolve(
        this.intent
          ? this.invalidateIntent()
          : this.reject("invalid_context", INVALID_CONTEXT),
      );
    }
    if (this.intent && !sameContext(current, this.intent.context))
      return Promise.resolve(this.invalidateIntent());

    const body = normalizeBody(kind, input);
    if (!body) {
      return Promise.resolve(
        this.intent
          ? rejectionState("invalid_input", INVALID_INPUT)
          : this.reject("invalid_input", INVALID_INPUT),
      );
    }

    if (this.intent) {
      if (this.intent.kind !== kind || !sameBody(body, this.intent.body))
        return Promise.resolve(
          rejectionState("payload_mismatch", PAYLOAD_MISMATCH),
        );
      if (this.active) return this.active;
      return Promise.resolve(this.state);
    }

    const reference = createReference();
    if (!reference)
      return Promise.resolve(this.reject("rejected", INTERNAL_ERROR));

    this.intent = Object.freeze({
      kind,
      entryId: this.entryId,
      context: Object.freeze({ ...current }),
      body,
      reference,
    });
    return this.runPost();
  }

  check(): Promise<RawStockSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.active) return this.active;
    if (this.state.status !== "uncertain") return Promise.resolve(this.state);
    return this.runCheck(intent);
  }

  retry(): Promise<RawStockSaveState> {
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

  dispose(): void {
    this.invalidateIntent();
  }

  invalidate(): void {
    this.invalidateIntent();
  }

  private currentContext(): RawStockSaveContext | null {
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

  private stale(generation: number): RawStockSaveState {
    if (!this.disposed && generation === this.generation)
      return this.invalidateIntent();
    return this.state;
  }

  private invalidateIntent(): RawStockSaveState {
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
    reason: RawStockSaveRejection,
    error: RawStockSaveError,
    freshInputRequired?: true,
  ): RawStockSaveState {
    this.state = rejectionState(reason, error, freshInputRequired);
    return this.state;
  }

  private uncertain(error: RawStockSaveError): RawStockSaveState {
    this.state = {
      status: "uncertain",
      error,
      ...(this.retryBlocked ? { retryBlocked: this.retryBlocked } : {}),
    };
    return this.state;
  }

  private commit(
    intent: Intent,
    result: RawStockActionResult,
  ): RawStockSaveState {
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.state = {
      status: "committed",
      kind: intent.kind,
      result: freezeDeep(result),
    };
    return this.state;
  }

  private runPost(): Promise<RawStockSaveState> {
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    const generation = this.generation;
    this.state = { status: "saving", kind: intent.kind };
    return this.track(this.performPost(intent, generation));
  }

  private runCheck(intent: Intent): Promise<RawStockSaveState> {
    const generation = this.generation;
    return this.track(this.reconcile(intent, generation));
  }

  private track(task: Promise<RawStockSaveState>): Promise<RawStockSaveState> {
    let tracked: Promise<RawStockSaveState>;
    tracked = task.finally(() => {
      if (this.active === tracked) this.active = null;
    });
    this.active = tracked;
    return tracked;
  }

  private async performPost(
    intent: Intent,
    generation: number,
  ): Promise<RawStockSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    let body: unknown;
    try {
      body = await api<unknown>(pathFor(intent), {
        method: "POST",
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
      if (rejection.reason === "stale") {
        this.unresolvedPost = false;
        this.retryBlocked = null;
        return this.reject(
          rejection.reason,
          rejection.error,
          rejection.freshInputRequired,
        );
      }
      if (rejection.reason === "conflict" || rejection.reason === "expired") {
        this.retryBlocked = rejection.reason;
        this.unresolvedPost = true;
        return this.uncertain(rejection.error);
      }
      if (this.unresolvedPost) return this.reconcile(intent, generation);
      return this.reject(rejection.reason, rejection.error);
    }

    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = rawStockActionResultSchema.safeParse(body);
    if (parsed.success && matchesResult(intent, parsed.data))
      return this.commit(intent, parsed.data);
    this.unresolvedPost = true;
    return this.uncertain(INVALID_RESPONSE);
  }

  private async reconcile(
    intent: Intent,
    generation: number,
  ): Promise<RawStockSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    this.state = { status: "checking", kind: intent.kind };
    let body: unknown;
    try {
      body = await api<unknown>(
        `/raw-material/operations/${encodeURIComponent(intent.reference.id)}`,
      );
    } catch {
      if (!this.isCurrent(intent, generation)) return this.stale(generation);
      return this.uncertain(LOOKUP_FAILED);
    }
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = rawStockActionLookupSchema.safeParse(body);
    if (!parsed.success) return this.uncertain(INVALID_RESPONSE);
    if (parsed.data.status === "unknown")
      return this.uncertain(RECEIPT_UNKNOWN);
    if (
      parsed.data.scope !==
        (intent.kind === "physical-check"
          ? RAW_STOCK_CHECK_OPERATION_SCOPE
          : RAW_WEIGHT_CORRECTION_OPERATION_SCOPE) ||
      parsed.data.createdAt !== intent.reference.createdAt ||
      !matchesResult(intent, parsed.data.result)
    )
      return this.uncertain(INVALID_RESPONSE);
    return this.commit(intent, parsed.data.result);
  }
}
