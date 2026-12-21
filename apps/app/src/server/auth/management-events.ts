import { and, desc, eq, lt, or } from "drizzle-orm";
import { managementEvents } from "../db/management-events";
import {
  isTelegramActionKind,
  type TelegramActionKind,
} from "../db/telegram-admin";
import type { Database } from "../lib/db";
import { AuthFlowError } from "./errors";
import { managementRead, type ManagementActor } from "./management";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 50;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_PATTERN = /^([0-9a-z]{1,11})_([0-9a-f]{32})$/;

export type ManagementEvent = Readonly<{
  id: string;
  actorId: string;
  action: TelegramActionKind;
  subjectId: string;
  at: string;
}>;

type EventCursor = Readonly<{ at: string; id: string }>;

function encodeCursor(cursor: EventCursor): string {
  // Keep the opaque cursor short enough for a Telegram callback as well as the app.
  return `${Date.parse(cursor.at).toString(36)}_${cursor.id.replaceAll("-", "").toLowerCase()}`;
}

function invalidCursor(): never {
  throw new AuthFlowError("invalid_request");
}

function decodeCursor(value: string | undefined): EventCursor | undefined {
  if (value === undefined) return undefined;
  const match = CURSOR_PATTERN.exec(value);
  if (!match?.[1] || !match[2]) return invalidCursor();
  const milliseconds = Number.parseInt(match[1], 36);
  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds < 0 ||
    !Number.isFinite(new Date(milliseconds).getTime())
  )
    return invalidCursor();
  const at = new Date(milliseconds).toISOString();
  const hex = match[2];
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  if (
    !Number.isFinite(Date.parse(at)) ||
    new Date(at).toISOString() !== at ||
    !UUID_PATTERN.test(id) ||
    encodeCursor({ at, id }) !== value
  ) {
    return invalidCursor();
  }
  return { at, id };
}

/**
 * Action names recorded before the cleanup keep listing under their current
 * action name instead of crashing validation.
 */
const LEGACY_ACTION_ALIASES: Readonly<Record<string, TelegramActionKind>> = {
  "owner.enrollment.issue": "owner.otp.issue",
  "staff.create": "user.create",
  "staff.update": "user.update",
  "staff.reset": "user.reset",
};

function checkedEvent(row: {
  id: string;
  actorId: string;
  action: string;
  subjectId: string;
  at: string;
}): ManagementEvent | null {
  const action = isTelegramActionKind(row.action)
    ? row.action
    : LEGACY_ACTION_ALIASES[row.action];
  if (
    !action ||
    !UUID_PATTERN.test(row.id) ||
    !row.actorId ||
    row.actorId.length > 36 ||
    !row.subjectId ||
    row.subjectId.length > 36 ||
    !Number.isFinite(Date.parse(row.at))
  )
    return null;
  return {
    id: row.id,
    actorId: row.actorId,
    action,
    subjectId: row.subjectId,
    at: row.at,
  };
}

export async function listManagementEvents(
  db: Database,
  actor: ManagementActor,
  cursor?: string,
  limit = DEFAULT_PAGE_SIZE,
): Promise<{ items: ManagementEvent[]; nextCursor: string | null }> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE)
    throw new AuthFlowError("invalid_request");
  const after = decodeCursor(cursor);
  return managementRead(db, actor, async (tx) => {
    const rows = await tx
      .select({
        id: managementEvents.id,
        actorId: managementEvents.actorId,
        action: managementEvents.action,
        subjectId: managementEvents.subjectId,
        at: managementEvents.at,
      })
      .from(managementEvents)
      .where(
        after
          ? or(
              lt(managementEvents.at, after.at),
              and(
                eq(managementEvents.at, after.at),
                lt(managementEvents.id, after.id),
              ),
            )
          : undefined,
      )
      .orderBy(desc(managementEvents.at), desc(managementEvents.id))
      .limit(limit + 1);
    const page = rows
      .slice(0, limit)
      .map(checkedEvent)
      .filter((event): event is ManagementEvent => event !== null);
    const last = page.at(-1);
    return {
      items: page,
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ at: last.at, id: last.id })
          : null,
    };
  });
}
