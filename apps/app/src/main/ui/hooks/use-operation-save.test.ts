import { beforeEach, describe, expect, test } from "bun:test";
import { ApiError } from "@kataria-syntex/app-core/api";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import type { toast } from "@/ui/components/toast";
import {
  createOperationSaveController,
  type OperationSaveController,
  type OperationSaveSnapshot,
  type OperationSaveStatus,
} from "./use-operation-save";

type TestUser = {
  id: string;
  permissionVersion: number;
  workRole: { id: string; version: number } | null;
};

const STAFF: TestUser = {
  id: "user-1",
  permissionVersion: 1,
  workRole: { id: "role-1", version: 1 },
};

let user: TestUser | null = null;
let statuses: OperationSaveStatus[] = [];
/** References the receipt read was asked about, in call order. */
let statusReads: StockOperationReference[] = [];
/** References the save POST was sent with, in call order. */
let attempts: StockOperationReference[] = [];
let notices: Array<{ title: string; description: string }> = [];
let snapshots: OperationSaveSnapshot[] = [];
let controller: OperationSaveController;

const saveFailure = (status: number, code: string) =>
  new ApiError(status, code);

/** Lets every pending await and the work queued behind it finish. */
function flush() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function deferred<T>() {
  let settle: (value: T) => void = () => undefined;
  let fail: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return {
    promise,
    resolve: (value: T) => settle(value),
    reject: (reason: unknown) => fail(reason),
  };
}

type Send = (
  body: unknown,
  reference: StockOperationReference,
) => Promise<{ id: string }>;

function respondWith(outcome: Promise<{ id: string }>): Send {
  return (_body, reference) => {
    attempts.push(reference);
    return outcome;
  };
}

/** Each attempt answers with the next outcome; the last one repeats. */
function respondInTurn(...outcomes: Array<Promise<{ id: string }>>): Send {
  let index = 0;
  return (_body, reference) => {
    attempts.push(reference);
    const outcome = outcomes[Math.min(index, outcomes.length - 1)];
    index += 1;
    return outcome;
  };
}

function locked() {
  const state = controller.snapshot();
  return state.busy !== null || state.recovery !== null;
}

/** A permission bump on the same user, as a role edit from the owner side does. */
function bumpPermissions(version: number) {
  user = {
    id: STAFF.id,
    permissionVersion: version,
    workRole: { id: "role-1", version },
  };
}

beforeEach(() => {
  user = { ...STAFF, workRole: STAFF.workRole && { ...STAFF.workRole } };
  statuses = [];
  statusReads = [];
  attempts = [];
  notices = [];
  snapshots = [];
  const notify: Pick<typeof toast, "error"> = {
    error: (title, options) => {
      notices.push({ title, description: options?.description ?? "" });
      return notices.length;
    },
  };
  controller = createOperationSaveController({
    kind: "packing",
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    readUserId: () => user?.id ?? null,
    readStatus: async (reference) => {
      statusReads.push(reference);
      return statuses.shift() ?? { status: "unknown" };
    },
    notify,
  });
  controller.mount();
});

describe("useOperationSave under a mid-flight permission change", () => {
  test("a committed write clears the intent, unlocks the guard and reports the save", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });
    expect(controller.snapshot()).toEqual({ busy: "write", recovery: null });

    // The POST is in flight when the owner edits this staff member's role, so
    // the response carries the next permission version.
    bumpPermissions(2);
    write.resolve({ id: "op-1" });
    await flush();

    expect(saved).toBe(1);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);
    expect(snapshots.at(-1)).toEqual({ busy: null, recovery: null });

    // The next click must not be dropped by an intent that was left behind.
    const again = deferred<{ id: string }>();
    controller.save({}, respondWith(again.promise), () => undefined);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    again.resolve({ id: "op-2" });
    await flush();
  });

  test("a network failure keeps the intent in recovery and checks and retries under the same reference", async () => {
    const first = deferred<{ id: string }>();
    const second = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondInTurn(first.promise, second.promise), () => {
      saved += 1;
    });

    bumpPermissions(2);
    first.reject(saveFailure(0, "network_error"));
    await flush();

    expect(controller.snapshot().busy).toBeNull();
    expect(controller.snapshot().recovery?.message).toContain(
      "could not confirm",
    );
    expect(controller.snapshot().recovery?.retryBlocked).toBe(false);
    expect(locked()).toBe(true);

    // A second bump must not break the receipt lookup for this intent.
    bumpPermissions(3);
    statuses = [{ status: "unknown" }];
    controller.check();
    await flush();
    expect(statusReads[0]).toBe(attempts[0]);
    expect(controller.snapshot().recovery?.message).toContain(
      "still unconfirmed",
    );

    controller.retry();
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    second.resolve({ id: "op-1" });
    await flush();

    expect(saved).toBe(1);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
  });

  test("a receipt that commits releases the guard and reports the save", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });
    write.reject(saveFailure(0, "network_error"));
    await flush();

    bumpPermissions(2);
    statuses = [{ status: "committed", result: { id: "op-1" } }];
    controller.check();
    await flush();

    expect(statusReads[0]).toBe(attempts[0]);
    expect(saved).toBe(1);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);
  });

  test("a receipt that reports nothing saved unlocks the form for a fresh reference", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);
    write.reject(saveFailure(0, "network_error"));
    await flush();

    bumpPermissions(2);
    statuses = [{ status: "not_saved" }];
    controller.check();
    await flush();

    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(notices[0]?.title).toBe("The earlier save did not go through");

    const retried = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(retried.promise), () => {
      saved += 1;
    });
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    retried.resolve({ id: "op-2" });
    await flush();
    expect(saved).toBe(1);
    expect(locked()).toBe(false);
  });

  test("an unconfirmed receipt keeps the panel reachable and a later check still commits", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });
    write.reject(saveFailure(0, "network_error"));
    await flush();

    bumpPermissions(2);
    statuses = [{ status: "unknown" }];
    controller.check();
    await flush();
    expect(locked()).toBe(true);
    expect(controller.snapshot().busy).toBeNull();

    // Never a dead panel: a second check still reaches the server.
    statuses = [{ status: "unknown" }];
    controller.check();
    await flush();
    expect(statusReads).toHaveLength(2);
    expect(statusReads[1]).toBe(attempts[0]);
    expect(locked()).toBe(true);

    bumpPermissions(3);
    statuses = [{ status: "committed", result: { id: "op-1" } }];
    controller.check();
    await flush();
    expect(saved).toBe(1);
    expect(locked()).toBe(false);
  });
});

describe("useOperationSave when the signed-in user changes", () => {
  test("signing out mid-write drops the intent instead of locking the guard", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });

    user = null;
    write.resolve({ id: "op-1" });
    await flush();

    expect(saved).toBe(0);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);

    // Signing back in as the same person must not resurrect the old intent:
    // nothing is left to check, retry, or hold the page.
    user = { ...STAFF, workRole: STAFF.workRole && { ...STAFF.workRole } };
    controller.check();
    controller.retry();
    await flush();
    expect(statusReads).toHaveLength(0);
    expect(attempts).toHaveLength(1);
    expect(locked()).toBe(false);
  });

  test("a failure after a user switch shows no recovery panel for the new user", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);

    user = { id: "user-2", permissionVersion: 1, workRole: null };
    write.reject(saveFailure(0, "network_error"));
    await flush();

    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(notices).toHaveLength(0);

    // The new user can save immediately, under their own reference.
    const next = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(next.promise), () => {
      saved += 1;
    });
    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    next.resolve({ id: "op-2" });
    await flush();
    expect(saved).toBe(1);
  });

  test("a recovery panel left by another user is cleared by the next action", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);
    write.reject(saveFailure(0, "network_error"));
    await flush();
    expect(controller.snapshot().recovery).not.toBeNull();

    user = { id: "user-2", permissionVersion: 1, workRole: null };
    controller.check();
    await flush();

    expect(statusReads).toHaveLength(0);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);
  });

  test("a stale intent from another user never blocks this user's first save", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);
    write.reject(saveFailure(0, "network_error"));
    await flush();
    expect(controller.snapshot().recovery).not.toBeNull();

    // The panel is still on screen when the app switches user, so the intent a
    // Save click would otherwise respect belongs to somebody else.
    user = { id: "user-2", permissionVersion: 1, workRole: null };
    const next = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(next.promise), () => {
      saved += 1;
    });

    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    next.resolve({ id: "op-2" });
    await flush();
    expect(saved).toBe(1);
    expect(locked()).toBe(false);
  });

  test("an unmount during an in-flight write cannot leave busy stuck after a remount", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });
    expect(controller.snapshot().busy).toBe("write");

    // The form goes away while the POST is still running, so its result lands
    // with nothing mounted to clear the flag.
    controller.unmount();
    write.resolve({ id: "op-1" });
    await flush();
    expect(saved).toBe(0);

    // Remounting must not republish a write that is no longer in flight.
    controller.mount();
    expect(snapshots.at(-1)).toEqual({ busy: null, recovery: null });
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);

    // The form is usable straight away, under a fresh reference.
    const next = deferred<{ id: string }>();
    controller.save({}, respondWith(next.promise), () => undefined);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    next.resolve({ id: "op-2" });
    await flush();
  });

  test("an unmounted form writes no state and starts no receipt read", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);
    write.reject(saveFailure(0, "network_error"));
    await flush();
    const published = snapshots.length;

    controller.unmount();
    controller.check();
    await flush();

    expect(statusReads).toHaveLength(0);
    expect(snapshots).toHaveLength(published);
  });

  test("a remount republishes the unresolved save instead of losing it", async () => {
    const write = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(write.promise), () => {
      saved += 1;
    });
    write.reject(saveFailure(0, "network_error"));
    await flush();

    // StrictMode and Android Activity hide/show both remount a live save.
    controller.unmount();
    controller.mount();
    expect(snapshots.at(-1)?.recovery).not.toBeNull();

    statuses = [{ status: "committed", result: { id: "op-1" } }];
    controller.check();
    await flush();
    expect(saved).toBe(1);
    expect(locked()).toBe(false);
  });
});

describe("useOperationSave retry and rejection handling", () => {
  test("a retry refused after an uncertain write keeps the recovery panel and the intent", async () => {
    const first = deferred<{ id: string }>();
    const retry = deferred<{ id: string }>();
    controller.save(
      {},
      respondInTurn(first.promise, retry.promise),
      () => undefined,
    );
    first.reject(saveFailure(0, "network_error"));
    await flush();

    retry.reject(saveFailure(403, "forbidden"));
    controller.retry();
    await flush();

    expect(controller.snapshot().recovery).not.toBeNull();
    expect(locked()).toBe(true);
    expect(notices).toHaveLength(0);

    // The original intent survived, so its receipt can still be read.
    statuses = [{ status: "not_saved" }];
    controller.check();
    await flush();
    expect(statusReads[0]).toBe(attempts[0]);
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(notices[0]?.title).toBe("The earlier save did not go through");
  });

  test("a first-write 4xx unlocks the form so the fields can be fixed and saved again", async () => {
    const first = deferred<{ id: string }>();
    controller.save({}, respondWith(first.promise), () => undefined);
    first.reject(saveFailure(400, "invalid_input"));
    await flush();

    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
    expect(locked()).toBe(false);
    expect(notices[0]?.title).toBe("Could not save");

    const second = deferred<{ id: string }>();
    let saved = 0;
    controller.save({}, respondWith(second.promise), () => {
      saved += 1;
    });
    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.id).not.toBe(attempts[0]?.id);
    second.resolve({ id: "op-2" });
    await flush();
    expect(saved).toBe(1);
  });

  test("a blocked reference keeps recovery with retry disabled", async () => {
    const first = deferred<{ id: string }>();
    controller.save({}, respondWith(first.promise), () => undefined);
    first.reject(saveFailure(409, "operation_conflict"));
    await flush();

    expect(controller.snapshot().recovery?.retryBlocked).toBe(true);
    expect(notices).toHaveLength(0);

    controller.retry();
    await flush();
    expect(attempts).toHaveLength(1);

    // Checking is the only way out, and it still works.
    statuses = [{ status: "not_saved" }];
    controller.check();
    await flush();
    expect(controller.snapshot()).toEqual({ busy: null, recovery: null });
  });

  test("a second click during a save or an unresolved recovery is ignored", async () => {
    const write = deferred<{ id: string }>();
    controller.save({}, respondWith(write.promise), () => undefined);
    controller.save({}, respondWith(write.promise), () => undefined);
    expect(attempts).toHaveLength(1);

    write.reject(saveFailure(0, "network_error"));
    await flush();
    controller.save({}, respondWith(write.promise), () => undefined);
    await flush();
    expect(attempts).toHaveLength(1);
    expect(locked()).toBe(true);
  });
});
