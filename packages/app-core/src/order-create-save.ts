/**
 * One orders create intent. The controller owns the payload and the
 * operation reference for the lifetime of that intent; the server owns the
 * receipt and its replay rules.
 *
 * It deliberately has no React, storage, timer or reachability integration.
 * A form creates one controller per save intent, calls submit() on an explicit
 * save, and calls dispose() when the form or its captured context goes away.
 */

import { ORDER_CREATE_OPERATION_SCOPE } from "@kataria-syntex/shared/orders-core";
import {
  orderCreateOperationLookupSchema,
  orderCreateInputSchema,
  orderSaveResultSchema,
  type OrderRecord,
  type OrderCreateInput,
} from "@kataria-syntex/shared/orders";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { parseUserRole, type UserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { isUncertainSaveError } from "./save-outcome-save";
import { friendlyError } from "./errors";
import { randomId } from "./id";

/** The identity and company a save belongs to. */
export type OrderCreateSaveContext = {
  userId: string;
  companyId: string;
  permissionVersion: number;
  role: UserRole;
  workRoleVersion: number;
};

type OrderCreateSaveError = {
  /** A stable, sanitized code — never a server stack or raw message. */
  code: string;
  /** User-facing copy suitable for a toast or inline notice. */
  message: string;
};

type OrderCreateSaveRejection =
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

/**
 * - saving: the one POST for this intent is active.
 * - checking: one read-only receipt GET is active.
 * - uncertain: a write may have committed; the original intent is preserved.
 * - rejected: a definitive response, or a local refusal. Conflict/expiry still
 *   require check() against the original reference before any new save.
 * - invalidated: the captured context changed or dispose() was called.
 */
export type OrderCreateSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "checking" }
  | {
      status: "uncertain";
      error: OrderCreateSaveError;
      retryBlocked?: "conflict" | "expired";
    }
  | { status: "committed"; order: OrderRecord }
  | {
      status: "rejected";
      reason: OrderCreateSaveRejection;
      error: OrderCreateSaveError;
    }
  | { status: "invalidated" };

type OrderCreateSaveOptions = {
  /**
   * Synchronous snapshot of the signed-in context. Return null when there is
   * no current account. The controller checks it before every action and
   * after every await; a changed value invalidates the intent.
   */
  readCurrentContext: () => OrderCreateSaveContext | null;
};

type OrderCreatePayload = OrderCreateInput;

type Intent = {
  context: OrderCreateSaveContext;
  payload: OrderCreatePayload;
  reference: StockOperationReference;
};

const INVALID_INPUT: OrderCreateSaveError = {
  code: "invalid_request",
  message: "Check the form fields and try again.",
};
const INVALID_CONTEXT: OrderCreateSaveError = {
  code: "invalid_context",
  message: "Your session, company or permissions changed. Reopen the form.",
};
const PAYLOAD_MISMATCH: OrderCreateSaveError = {
  code: "payload_mismatch",
  message:
    "This save belongs to different details. Check the original save before starting a new one.",
};
const INTERNAL_ERROR: OrderCreateSaveError = {
  code: "internal_error",
  message: "Something went wrong. Try again.",
};
const INVALID_RESPONSE: OrderCreateSaveError = {
  code: "invalid_response",
  message:
    "The server reply could not be verified. Check the original save before trying again.",
};
const INVALID_RECEIPT: OrderCreateSaveError = {
  code: "invalid_receipt",
  message:
    "The saved result could not be verified. Check the original save before trying again.",
};
const RECEIPT_UNKNOWN: OrderCreateSaveError = {
  code: "receipt_unknown",
  message: "The save could not be confirmed yet. Check again before retrying.",
};
const LOOKUP_FAILED: OrderCreateSaveError = {
  code: "lookup_failed",
  message: "The save could not be confirmed yet. Check again before retrying.",
};

function normalizeContext(
  value: OrderCreateSaveContext | null,
): OrderCreateSaveContext | null {
  if (!value || typeof value !== "object") return null;
  const role = parseUserRole(value.role);
  if (
    !role ||
    (role !== "staff" && role !== "super_admin") ||
    !Number.isSafeInteger(value.workRoleVersion) ||
    value.workRoleVersion < 0 ||
    (role === "staff" && value.workRoleVersion < 1) ||
    typeof value.userId !== "string" ||
    value.userId.length === 0 ||
    value.userId.length > 64 ||
    value.userId.trim().length === 0 ||
    typeof value.companyId !== "string" ||
    value.companyId.length === 0 ||
    value.companyId.length > 64 ||
    value.companyId.trim().length === 0 ||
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
  left: OrderCreateSaveContext,
  right: OrderCreateSaveContext,
): boolean {
  return (
    left.userId === right.userId &&
    left.companyId === right.companyId &&
    left.permissionVersion === right.permissionVersion &&
    left.role === right.role &&
    left.workRoleVersion === right.workRoleVersion
  );
}

function normalizePayload(
  input: Omit<OrderCreateInput, "companyId">,
  companyId: string,
): OrderCreatePayload | null {
  if (!input || typeof input !== "object") return null;
  const parsed = orderCreateInputSchema.safeParse({ ...input, companyId });
  return parsed.success ? parsed.data : null;
}

function samePayload(
  left: OrderCreatePayload,
  right: OrderCreatePayload,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
function matchesSavedEntry(
  payload: OrderCreatePayload,
  order: OrderRecord,
): boolean {
  return (
    order.companyId === payload.companyId &&
    order.date === payload.date &&
    order.dueDate === payload.dueDate &&
    order.partyId === payload.partyId &&
    order.orderType === payload.orderType &&
    order.deliveryLocationId === payload.deliveryLocationId &&
    order.partyReference === payload.partyReference &&
    order.notes === payload.notes &&
    order.lines.length === payload.lines.length &&
    payload.lines.every((line, index) => {
      const saved = order.lines[index];
      return (
        saved !== undefined &&
        line.denier === saved.denier &&
        line.colorId === saved.colorId &&
        line.targetKg === saved.targetKg &&
        line.targetCones === saved.targetCones &&
        line.notes === saved.notes
      );
    })
  );
}

function createReference(): StockOperationReference | null {
  try {
    const parsed = stockOperationReferenceSchema.safeParse({
      id: randomId(),
      createdAt: new Date().toISOString(),
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function rejectionState(
  reason: OrderCreateSaveRejection,
  error: OrderCreateSaveError,
): OrderCreateSaveState {
  return { status: "rejected", reason, error };
}

function uncertainError(error: unknown): OrderCreateSaveError {
  if (error instanceof ApiError)
    return { code: error.code, message: friendlyError(error) };
  return {
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function rejectionFromError(error: unknown): {
  reason: OrderCreateSaveRejection;
  error: OrderCreateSaveError;
} {
  if (!(error instanceof ApiError))
    return { reason: "rejected", error: INTERNAL_ERROR };
  const failure = { code: error.code, message: friendlyError(error) };
  if (error.status === 400) return { reason: "validation", error: failure };
  if (error.status === 401) return { reason: "unauthorized", error: failure };
  if (error.status === 403) return { reason: "forbidden", error: failure };
  if (error.status === 426)
    return { reason: "update_required", error: failure };
  if (error.status === 429) return { reason: "rate_limited", error: failure };
  if (error.status === 409) {
    if (error.code === "operation_conflict")
      return { reason: "conflict", error: failure };
    if (error.code === "operation_expired")
      return { reason: "expired", error: failure };
  }
  return { reason: "rejected", error: failure };
}

export class OrderCreateSaveController {
  private readonly readCurrentContext: () => OrderCreateSaveContext | null;
  private intent: Intent | null = null;
  private state: OrderCreateSaveState = { status: "idle" };
  private active: Promise<OrderCreateSaveState> | null = null;
  private generation = 0;
  private disposed = false;
  private unresolvedPost = false;
  private retryBlocked: "conflict" | "expired" | null = null;

  constructor(options: OrderCreateSaveOptions) {
    this.readCurrentContext = options.readCurrentContext;
  }

  /** Current state. A changed context clears a captured result immediately. */
  getState(): OrderCreateSaveState {
    if (!this.disposed && this.intent && !this.isContextCurrent(this.intent))
      return this.invalidateIntent();
    return this.state;
  }

  /**
   * Explicit save. Invalid input or context never creates a reference or
   * touches the network. Once an intent exists, a different payload is
   * refused without replacing it, and repeated calls do not replay a write.
   */
  submit(
    input: Omit<OrderCreateInput, "companyId">,
  ): Promise<OrderCreateSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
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

    const companyId = this.intent?.context.companyId ?? current.companyId;
    const payload = normalizePayload(input, companyId);
    if (!payload) {
      return Promise.resolve(
        this.intent
          ? rejectionState("invalid_input", INVALID_INPUT)
          : this.reject("invalid_input", INVALID_INPUT),
      );
    }

    if (this.intent) {
      if (!samePayload(payload, this.intent.payload))
        return Promise.resolve(
          rejectionState("payload_mismatch", PAYLOAD_MISMATCH),
        );
      if (this.active) return this.active;
      return Promise.resolve(this.state);
    }

    const reference = createReference();
    if (!reference)
      return Promise.resolve(this.reject("rejected", INTERNAL_ERROR));

    this.intent = {
      context: Object.freeze({ ...current }),
      payload: structuredClone(payload),
      reference: Object.freeze(reference),
    };
    return this.runPost();
  }

  /**
   * Read-only reconciliation. It never POSTs. A valid committed receipt for
   * this reference resolves the intent; unknown or failed lookups preserve it.
   */
  checkStatus(): Promise<OrderCreateSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (this.active) return this.active;
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.state.status === "committed") return Promise.resolve(this.state);
    return this.runCheck(intent, this.state);
  }

  /**
   * Explicit retry of the original payload and reference. Never generates a
   * new reference, never runs in the background, and refuses conflict/expiry
   * states: those must be reconciled with check() first.
   */
  retryOriginal(): Promise<OrderCreateSaveState> {
    if (this.disposed) return Promise.resolve(this.state);
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    if (this.active) return this.active;
    if (!this.isContextCurrent(intent))
      return Promise.resolve(this.invalidateIntent());
    if (this.state.status === "committed") return Promise.resolve(this.state);
    if (this.retryBlocked) return Promise.resolve(this.state);
    if (this.state.status === "saving" || this.state.status === "checking")
      return Promise.resolve(this.state);
    return this.runPost();
  }

  /** Clear the private intent and suppress any completion still in flight. */
  dispose(): void {
    this.invalidateIntent();
  }

  /** Alias for dispose(), named for context-change wiring. */
  invalidate(): void {
    this.invalidateIntent();
  }

  private currentContext(): OrderCreateSaveContext | null {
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

  private stale(generation: number): OrderCreateSaveState {
    if (!this.disposed && generation === this.generation)
      return this.invalidateIntent();
    return this.state;
  }

  private invalidateIntent(): OrderCreateSaveState {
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
    reason: OrderCreateSaveRejection,
    error: OrderCreateSaveError,
  ): OrderCreateSaveState {
    this.state = rejectionState(reason, error);
    return this.state;
  }

  private uncertain(error: OrderCreateSaveError): OrderCreateSaveState {
    this.state = {
      status: "uncertain",
      error,
      ...(this.retryBlocked ? { retryBlocked: this.retryBlocked } : {}),
    };
    return this.state;
  }

  private commit(order: OrderRecord): OrderCreateSaveState {
    this.unresolvedPost = false;
    this.retryBlocked = null;
    this.state = { status: "committed", order: Object.freeze({ ...order }) };
    return this.state;
  }

  private runPost(): Promise<OrderCreateSaveState> {
    const intent = this.intent;
    if (!intent) return Promise.resolve(this.state);
    const generation = this.generation;
    this.state = { status: "saving" };
    let task: Promise<OrderCreateSaveState>;
    task = this.performPost(intent, generation).finally(() => {
      if (this.active === task) this.active = null;
    });
    this.active = task;
    return task;
  }

  private runCheck(
    intent: Intent,
    fallback: OrderCreateSaveState,
  ): Promise<OrderCreateSaveState> {
    const generation = this.generation;
    let task: Promise<OrderCreateSaveState>;
    task = this.reconcile(intent, generation, fallback).finally(() => {
      if (this.active === task) this.active = null;
    });
    this.active = task;
    return task;
  }

  private async performPost(
    intent: Intent,
    generation: number,
  ): Promise<OrderCreateSaveState> {
    let body: unknown;
    try {
      body = await api<unknown>("/orders", {
        method: "POST",
        body: intent.payload,
        operation: intent.reference,
      });
    } catch (error) {
      if (!this.isCurrent(intent, generation)) return this.stale(generation);
      if (isUncertainSaveError(error)) {
        this.unresolvedPost = true;
        return this.reconcile(intent, generation, {
          status: "uncertain",
          error: uncertainError(error),
        });
      }
      const rejection = rejectionFromError(error);
      const earlierPostUnresolved = this.unresolvedPost;
      if (rejection.reason === "conflict" || rejection.reason === "expired") {
        this.retryBlocked = rejection.reason;
        this.unresolvedPost = true;
      }
      // A rejected retry says nothing about an earlier lost acknowledgement.
      // Only a matching receipt can clear uncertainty about that earlier POST.
      if (earlierPostUnresolved)
        return this.reconcile(intent, generation, {
          status: "uncertain",
          error: rejection.error,
        });
      if (rejection.reason !== "conflict" && rejection.reason !== "expired")
        this.intent = null;
      return this.reject(rejection.reason, rejection.error);
    }
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    const parsed = orderSaveResultSchema.safeParse(body);
    if (parsed.success && matchesSavedEntry(intent.payload, parsed.data.order))
      return this.commit(parsed.data.order);
    this.unresolvedPost = true;
    return this.reconcile(intent, generation, {
      status: "uncertain",
      error: INVALID_RESPONSE,
    });
  }

  /**
   * One receipt GET. The caller must already have checked the context; every
   * await is followed by another check before state or follow-up work.
   */
  private async reconcile(
    intent: Intent,
    generation: number,
    fallback: OrderCreateSaveState,
  ): Promise<OrderCreateSaveState> {
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    this.state = { status: "checking" };
    let body: unknown;
    try {
      body = await api<unknown>(
        `/orders/operations/${encodeURIComponent(intent.reference.id)}`,
      );
    } catch {
      if (!this.isCurrent(intent, generation)) return this.stale(generation);
      return this.receiptUnavailable(fallback, LOOKUP_FAILED);
    }
    if (!this.isCurrent(intent, generation)) return this.stale(generation);
    return this.applyReceipt(intent, body, fallback);
  }

  private applyReceipt(
    intent: Intent,
    body: unknown,
    fallback: OrderCreateSaveState,
  ): OrderCreateSaveState {
    const parsed = orderCreateOperationLookupSchema.safeParse(body);
    if (!parsed.success)
      return this.receiptUnavailable(fallback, INVALID_RECEIPT);
    if (parsed.data.status === "unknown")
      return this.receiptUnavailable(fallback, RECEIPT_UNKNOWN);
    if (
      parsed.data.scope !== ORDER_CREATE_OPERATION_SCOPE ||
      parsed.data.createdAt !== intent.reference.createdAt ||
      !matchesSavedEntry(intent.payload, parsed.data.result.order)
    )
      return this.receiptUnavailable(fallback, INVALID_RECEIPT);
    return this.commit(parsed.data.result.order);
  }

  private receiptUnavailable(
    fallback: OrderCreateSaveState,
    error: OrderCreateSaveError,
  ): OrderCreateSaveState {
    if (fallback.status === "rejected") {
      this.state = fallback;
      return fallback;
    }
    return this.uncertain(error);
  }
}
