/**
 * Hands files to the WhatsApp page through the DevTools protocol, only while
 * the person's click on Attach is being handled. Selectors and probes live in
 * whatsapp-dom.ts.
 */
import type { Debugger } from "electron";
import { setTimeout as wait } from "node:timers/promises";
import {
  ACTIVE_CHAT_KEY_EXPRESSION,
  ATTACH_BUTTON_POINT_EXPRESSION,
  CHAT_ELEMENT_EXPRESSIONS,
  DOCUMENT_INPUT_EXPRESSION,
  DOCUMENT_ITEM_POINT_EXPRESSION,
  DROP_POINT_EXPRESSION,
  PREVIEW_OPEN_EXPRESSION,
  acceptsPdf,
  isPoint,
  type Point,
} from "./whatsapp-dom";

type EvaluateReply = {
  result?: { value?: unknown; objectId?: string; subtype?: string };
  exceptionDetails?: unknown;
};

function readReply(reply: unknown): EvaluateReply {
  return reply !== null && typeof reply === "object"
    ? (reply as EvaluateReply)
    : {};
}

export async function evaluate(
  dbg: Debugger,
  expression: string,
): Promise<unknown> {
  const reply = readReply(
    await dbg.sendCommand("Runtime.evaluate", {
      expression,
      returnByValue: true,
    }),
  );
  return reply.exceptionDetails ? undefined : reply.result?.value;
}

async function evaluateObject(
  dbg: Debugger,
  expression: string,
): Promise<string | null> {
  const reply = readReply(
    await dbg.sendCommand("Runtime.evaluate", { expression }),
  );
  if (reply.exceptionDetails || reply.result?.subtype === "null") return null;
  return reply.result?.objectId ?? null;
}

/** Identifies the open chat: its title and identifiers plus the node
 *  identities of its page elements. Null when any part is missing, which
 *  stops the handoff. */
export async function activeChatKey(dbg: Debugger): Promise<string | null> {
  const described = await evaluate(dbg, ACTIVE_CHAT_KEY_EXPRESSION);
  if (typeof described !== "string" || described.length === 0) return null;
  const nodes: number[] = [];
  for (const expression of CHAT_ELEMENT_EXPRESSIONS) {
    const objectId = await evaluateObject(dbg, expression);
    if (!objectId) return null;
    const reply: unknown = await dbg.sendCommand("DOM.describeNode", {
      objectId,
    });
    const node =
      reply !== null && typeof reply === "object" && "node" in reply
        ? reply.node
        : null;
    const backendNodeId =
      node !== null && typeof node === "object" && "backendNodeId" in node
        ? node.backendNodeId
        : null;
    if (typeof backendNodeId !== "number") return null;
    nodes.push(backendNodeId);
  }
  return JSON.stringify([described, nodes]);
}

async function waitForPreview(
  dbg: Debugger,
  ms: number,
  signal: AbortSignal,
): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    signal.throwIfAborted();
    const open = await evaluate(dbg, PREVIEW_OPEN_EXPRESSION);
    signal.throwIfAborted();
    if (open === true) return true;
    await wait(200, undefined, { signal });
  }
  return false;
}

/** Stops a handoff when staff cancel, open another chat or move the page. */
export type AttachGuard = {
  signal: AbortSignal;
  verifyChat: () => Promise<void>;
  verifyBounds: () => void;
};

/** Fallback: a trusted drag-and-drop of the real files onto the chat. */
export async function dropFiles(
  dbg: Debugger,
  paths: string[],
  guard: AttachGuard,
): Promise<boolean> {
  const { signal, verifyChat, verifyBounds } = guard;
  verifyBounds();
  const point = await evaluate(dbg, DROP_POINT_EXPRESSION);
  if (!isPoint(point)) return false;
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "dragOver", "drop"]) {
    await verifyChat();
    verifyBounds();
    await dbg.sendCommand("Input.dispatchDragEvent", {
      type,
      x: point.x,
      y: point.y,
      data,
    });
    if (type === "dragOver") await wait(60, undefined, { signal });
  }
  return waitForPreview(dbg, 4_000, signal);
}

async function click(
  dbg: Debugger,
  point: Point,
  guard: AttachGuard,
): Promise<void> {
  const { verifyChat, verifyBounds } = guard;
  const base = { x: point.x, y: point.y, button: "left", clickCount: 1 };
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...base,
  });
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...base,
  });
}

async function pressEscape(dbg: Debugger): Promise<void> {
  const key = {
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  };
  await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

type FileInputTarget = { objectId: string } | { backendNodeId: number };

/** The input's `accept` value: the string when the attribute is present,
 *  null when a successful describe verifiably shows it absent, and
 *  undefined when the describe could not be read, and the caller fails
 *  closed on undefined instead of handing PDFs to an unverified input. */
async function inputAccept(
  dbg: Debugger,
  target: FileInputTarget,
): Promise<string | null | undefined> {
  try {
    const reply: unknown = await dbg.sendCommand("DOM.describeNode", target);
    const node =
      reply !== null && typeof reply === "object" && "node" in reply
        ? reply.node
        : null;
    const attributes =
      node !== null && typeof node === "object" && "attributes" in node
        ? node.attributes
        : null;
    if (!Array.isArray(attributes)) return undefined;
    const index = attributes.indexOf("accept");
    if (index < 0) return null;
    const value: unknown = attributes[index + 1];
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Gives the files to a file input that can take a PDF, then waits for
 *  WhatsApp's preview. */
async function handOver(
  dbg: Debugger,
  target: FileInputTarget,
  paths: string[],
  guard: AttachGuard,
): Promise<boolean> {
  const { signal, verifyChat, verifyBounds } = guard;
  if (!acceptsPdf(await inputAccept(dbg, target))) return false;
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("DOM.setFileInputFiles", { files: paths, ...target });
  return waitForPreview(dbg, 4_000, signal);
}

/** Primary: the same steps as staff, Attach then Document, with the file
 *  picker WhatsApp opens taken over so no system dialog appears. Works
 *  however WhatsApp mounts its input, as long as Document opens a picker;
 *  a document input WhatsApp already shows is the fallback. */
export async function setInputFiles(
  dbg: Debugger,
  paths: string[],
  guard: AttachGuard,
): Promise<boolean> {
  const { signal, verifyChat, verifyBounds } = guard;
  let chooser: number | null = null;
  const onMessage = (_event: unknown, method: string, params: unknown) => {
    if (
      method === "Page.fileChooserOpened" &&
      params !== null &&
      typeof params === "object" &&
      "backendNodeId" in params &&
      typeof params.backendNodeId === "number"
    )
      chooser = params.backendNodeId;
  };
  dbg.on("message", onMessage);
  let menuOpen = false;
  try {
    await dbg.sendCommand("Page.enable");
    await dbg.sendCommand("Page.setInterceptFileChooserDialog", {
      enabled: true,
    });
    verifyBounds();
    // A menu left open is used as is: pressing Attach again would close it.
    let item: unknown = await evaluate(dbg, DOCUMENT_ITEM_POINT_EXPRESSION);
    if (!isPoint(item)) {
      const button = await evaluate(dbg, ATTACH_BUTTON_POINT_EXPRESSION);
      if (!isPoint(button)) return false;
      await verifyChat();
      await click(dbg, button, guard);
      menuOpen = true;
      for (let i = 0; i < 15 && !isPoint(item); i++) {
        await wait(100, undefined, { signal });
        item = await evaluate(dbg, DOCUMENT_ITEM_POINT_EXPRESSION);
      }
    } else menuOpen = true;
    if (!isPoint(item)) return false;
    await click(dbg, item, guard);
    // Picking an item closes the menu.
    menuOpen = false;
    for (let i = 0; i < 20 && chooser === null; i++)
      await wait(100, undefined, { signal });
    // An input left from an earlier attach may no longer be wired up, so
    // it is used only when no picker opened.
    const input =
      chooser === null
        ? await evaluateObject(dbg, DOCUMENT_INPUT_EXPRESSION)
        : null;
    const picked: FileInputTarget | null =
      chooser !== null
        ? { backendNodeId: chooser }
        : input
          ? { objectId: input }
          : null;
    if (!picked) return false;
    return await handOver(dbg, picked, paths, guard);
  } finally {
    dbg.removeListener("message", onMessage);
    await dbg
      .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false })
      .catch(() => {});
    if (menuOpen && !signal.aborted) await pressEscape(dbg).catch(() => {});
  }
}
