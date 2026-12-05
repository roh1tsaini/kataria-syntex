import {
  JOB_SEND_CREATE_SCOPE,
  roundJobKg,
} from "@kataria-syntex/shared/job-work-core";
import {
  jobSendCreateLookupSchema,
  jobSendCreateProofSchema,
  jobSendRequestHash,
  jobSendSchema,
  type JobSend,
  type JobSendInput,
} from "@kataria-syntex/shared/job-work";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import { api, ApiError } from "./api";
import { isUncertainSaveError } from "./save-outcome-save";
import { friendlyError } from "./errors";
import type { RawCreateSaveContext } from "./raw-create-save";

type SaveError = { code: string; message: string };
export type JobSendCreateSaveState =
  | { status: "idle" | "saving" | "checking" | "invalidated" }
  | { status: "uncertain" | "rejected"; error: SaveError }
  | { status: "committed"; send: JobSend };

type Intent = {
  context: RawCreateSaveContext;
  input: JobSendInput;
  hash: string;
};

const invalidContext: SaveError = {
  code: "invalid_context",
  message: "Your session, company or permissions changed. Reopen the form.",
};
const uncertainReply: SaveError = {
  code: "unverified_save",
  message:
    "The save could not be confirmed. Check its status or retry the original save.",
};

function contextSnapshot(
  value: RawCreateSaveContext | null,
): RawCreateSaveContext | null {
  if (
    !value ||
    typeof value.userId !== "string" ||
    !value.userId.trim() ||
    value.userId.length > 64 ||
    typeof value.companyId !== "string" ||
    !value.companyId.trim() ||
    value.companyId.length > 36 ||
    !Number.isSafeInteger(value.permissionVersion) ||
    value.permissionVersion < 1 ||
    value.permissionVersion > 2_147_483_647 ||
    !Number.isSafeInteger(value.workRoleVersion) ||
    value.workRoleVersion < 0 ||
    !parseUserRole(value.role) ||
    (value.role !== "staff" && value.role !== "super_admin") ||
    (value.role === "staff" && value.workRoleVersion < 1)
  )
    return null;
  return {
    userId: value.userId,
    companyId: value.companyId,
    permissionVersion: value.permissionVersion,
    role: value.role,
    workRoleVersion: value.workRoleVersion,
  };
}

function sameContext(
  a: RawCreateSaveContext,
  b: RawCreateSaveContext,
): boolean {
  return (
    a.userId === b.userId &&
    a.companyId === b.companyId &&
    a.permissionVersion === b.permissionVersion &&
    a.role === b.role &&
    a.workRoleVersion === b.workRoleVersion
  );
}

function matchesSend(input: JobSendInput, send: JobSend): boolean {
  return (
    send.id === input.id &&
    send.companyId === input.companyId &&
    send.workerId === input.workerId &&
    send.sourceBatchId === input.sourceBatchId &&
    send.date === input.date &&
    send.material === input.material &&
    send.grossKg === roundJobKg(input.grossKg) &&
    send.manualLess === (input.manualLessKg !== null) &&
    (input.manualLessKg === null ||
      send.lessKg === roundJobKg(input.manualLessKg)) &&
    (send.allowanceKg ?? null) ===
      (input.allowanceKg == null ? null : roundJobKg(input.allowanceKg)) &&
    send.cones === input.cones &&
    send.bags === input.bags &&
    send.allMaterialMoved === input.allMaterialMoved &&
    send.remarks === input.remarks &&
    send.rows.length > 0 &&
    (input.colorIds.length === 1 ||
      send.rows.length === input.colorIds.length) &&
    send.rows.every((row, i) => {
      const plan = input.colorPlans?.[i];
      return (
        row.colorId ===
          (input.colorIds.length === 1
            ? input.colorIds[0]
            : input.colorIds[i]) &&
        (!plan ||
          ((row.plannedKg ?? null) ===
            (plan.plannedKg === null ? null : roundJobKg(plan.plannedKg)) &&
            (row.deliveryPartyId ?? null) === plan.deliveryPartyId &&
            (row.brokerId ?? null) === plan.brokerId))
      );
    })
  );
}

/** Owns one immutable create intent. Only an explicit retry resends it. */
export class JobSendCreateSaveController {
  private state: JobSendCreateSaveState = { status: "idle" };
  private intent: Intent | null = null;
  private active: Promise<JobSendCreateSaveState> | null = null;
  private disposed = false;
  private generation = 0;
  private wasUncertain = false;

  constructor(
    private readonly options: {
      readCurrentContext: () => RawCreateSaveContext | null;
    },
  ) {}

  getState(): JobSendCreateSaveState {
    if (this.intent && !this.current(this.intent.context))
      return this.invalidate();
    return this.state;
  }

  submit(input: JobSendInput): Promise<JobSendCreateSaveState> {
    if (this.disposed || this.intent || this.active)
      return this.active ?? Promise.resolve(this.getState());
    const parsed = jobSendSchema.safeParse(input);
    const context = this.readContext();
    if (!parsed.success)
      return Promise.resolve(
        (this.state = {
          status: "rejected",
          error: {
            code: "invalid_request",
            message: "Check the form fields and try again.",
          },
        }),
      );
    if (!context || context.companyId !== parsed.data.companyId)
      return Promise.resolve(
        (this.state = { status: "rejected", error: invalidContext }),
      );
    const frozen = Object.freeze({
      ...parsed.data,
      colorIds: Object.freeze([...parsed.data.colorIds]),
      ...(parsed.data.colorPlans
        ? {
            colorPlans: Object.freeze(
              parsed.data.colorPlans.map((plan) => Object.freeze({ ...plan })),
            ),
          }
        : {}),
    }) as JobSendInput;
    const generation = this.generation;
    this.state = { status: "saving" };
    return this.track(this.start(context, frozen, generation));
  }

  retry(): Promise<JobSendCreateSaveState> {
    if (this.active) return this.active;
    if (!this.intent || this.state.status !== "uncertain")
      return Promise.resolve(this.getState());
    if (!this.current(this.intent.context))
      return Promise.resolve(this.invalidate());
    this.state = { status: "saving" };
    return this.track(this.post(this.intent, this.generation));
  }

  check(): Promise<JobSendCreateSaveState> {
    if (this.active) return this.active;
    if (!this.intent || this.state.status !== "uncertain")
      return Promise.resolve(this.getState());
    if (!this.current(this.intent.context))
      return Promise.resolve(this.invalidate());
    this.state = { status: "checking" };
    return this.track(this.lookup(this.intent, this.generation));
  }

  dispose(): void {
    this.invalidate();
  }

  private readContext(): RawCreateSaveContext | null {
    try {
      return contextSnapshot(this.options.readCurrentContext());
    } catch {
      return null;
    }
  }
  private current(context: RawCreateSaveContext): boolean {
    const current = this.readContext();
    return !this.disposed && current !== null && sameContext(current, context);
  }
  private valid(context: RawCreateSaveContext, generation: number): boolean {
    return generation === this.generation && this.current(context);
  }
  private invalidate(): JobSendCreateSaveState {
    this.disposed = true;
    this.generation++;
    this.intent = null;
    return (this.state = { status: "invalidated" });
  }
  private track(
    task: Promise<JobSendCreateSaveState>,
  ): Promise<JobSendCreateSaveState> {
    let active: Promise<JobSendCreateSaveState>;
    active = task.finally(() => {
      if (this.active === active) this.active = null;
    });
    return (this.active = active);
  }
  private uncertain(error: SaveError = uncertainReply): JobSendCreateSaveState {
    this.wasUncertain = true;
    return (this.state = { status: "uncertain", error });
  }
  private async start(
    context: RawCreateSaveContext,
    input: JobSendInput,
    generation: number,
  ): Promise<JobSendCreateSaveState> {
    let hash: string;
    try {
      hash = await jobSendRequestHash(input);
    } catch {
      return this.valid(context, generation)
        ? (this.state = {
            status: "rejected",
            error: {
              code: "invalid_request",
              message: "Could not prepare the save. Try again.",
            },
          })
        : this.invalidate();
    }
    if (!this.valid(context, generation)) return this.invalidate();
    const intent = Object.freeze({
      context: Object.freeze(context),
      input,
      hash,
    });
    this.intent = intent;
    return this.post(intent, generation);
  }
  private proof(intent: Intent, body: unknown): JobSend | null {
    const parsed = jobSendCreateProofSchema.safeParse(body);
    if (!parsed.success) return null;
    const proof = parsed.data;
    return proof.scope === JOB_SEND_CREATE_SCOPE &&
      proof.companyId === intent.context.companyId &&
      proof.userId === intent.context.userId &&
      proof.requestHash === intent.hash &&
      matchesSend(intent.input, proof.send)
      ? proof.send
      : null;
  }
  private async post(
    intent: Intent,
    generation: number,
  ): Promise<JobSendCreateSaveState> {
    let body: unknown;
    try {
      body = await api<unknown>("/job-work/send", {
        method: "POST",
        body: intent.input,
      });
    } catch (error) {
      if (!this.valid(intent.context, generation)) return this.invalidate();
      const failure =
        error instanceof ApiError
          ? { code: error.code, message: friendlyError(error) }
          : uncertainReply;
      if (this.wasUncertain || isUncertainSaveError(error))
        return this.uncertain(failure);
      this.intent = null;
      return (this.state = { status: "rejected", error: failure });
    }
    if (!this.valid(intent.context, generation)) return this.invalidate();
    const send = this.proof(intent, body);
    return send
      ? (this.state = { status: "committed", send })
      : this.uncertain();
  }
  private async lookup(
    intent: Intent,
    generation: number,
  ): Promise<JobSendCreateSaveState> {
    let body: unknown;
    const query = new URLSearchParams({
      company: intent.context.companyId,
      hash: intent.hash,
    });
    try {
      body = await api<unknown>(
        `/job-work/send/${encodeURIComponent(intent.input.id)}/create?${query}`,
      );
    } catch {
      return this.valid(intent.context, generation)
        ? this.uncertain()
        : this.invalidate();
    }
    if (!this.valid(intent.context, generation)) return this.invalidate();
    const parsed = jobSendCreateLookupSchema.safeParse(body);
    if (!parsed.success || parsed.data.status !== "committed")
      return this.uncertain();
    const send = this.proof(intent, parsed.data);
    return send
      ? (this.state = { status: "committed", send })
      : this.uncertain();
  }
}
