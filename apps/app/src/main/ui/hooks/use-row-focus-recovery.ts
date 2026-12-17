import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

const MODAL_CONTENT_SELECTOR = [
  '[data-slot="alert-dialog-content"]',
  '[data-slot="dialog-content"]',
  '[data-slot="drawer-content"]',
].join(", ");

const ROW_PRIMARY_SELECTOR = ".record-link, .receipt-title, [data-device-open]";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  'input:not(:disabled):not([type="hidden"])',
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const RECOVERY_TTL_MS = 10_000;

type PendingRecovery = {
  id: string;
  index: number;
  rowEl: HTMLElement | null;
  boardListEl: HTMLElement | null;
  boardIndex: number;
  armedAt: number;
};

function isVisibleFocusable(element: HTMLElement): boolean {
  if (element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  if (element.matches(':disabled, [aria-disabled="true"]')) return false;
  if (element.closest("fieldset:disabled")) return false;
  if (element.tabIndex < 0) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return element.getClientRects().length > 0;
}

function findRowPrimaryControl(rowEl: HTMLElement): HTMLElement | null {
  for (const primary of rowEl.querySelectorAll(ROW_PRIMARY_SELECTOR)) {
    if (primary instanceof HTMLElement && isVisibleFocusable(primary)) {
      return primary;
    }
  }
  for (const control of rowEl.querySelectorAll(FOCUSABLE_SELECTOR)) {
    if (control instanceof HTMLElement && isVisibleFocusable(control)) {
      return control;
    }
  }
  return null;
}

function findRowElement(
  container: HTMLElement | null,
  rowId: string,
  index: number,
): HTMLElement | null {
  if (!container) return null;
  const boardCard = container.querySelector<HTMLElement>(
    `[data-record-id="${CSS.escape(rowId)}"]`,
  );
  if (boardCard) return boardCard;

  for (const candidate of container.querySelectorAll<HTMLElement>(
    `[data-index="${index}"]`,
  )) {
    if (!candidate.classList.contains("register-board-item")) {
      return candidate;
    }
  }

  const listItems = container.querySelectorAll<HTMLElement>(
    "tbody > tr, ul.receipt-cards > li, ul.settings-list > li",
  );
  return listItems[index] ?? null;
}

function hasActiveModal(): boolean {
  for (const node of document.querySelectorAll<HTMLElement>(
    MODAL_CONTENT_SELECTOR,
  )) {
    if (
      node.hasAttribute("data-closed") ||
      node.hasAttribute("data-ending-style")
    ) {
      continue;
    }
    if (node.getClientRects().length === 0) continue;
    const style = window.getComputedStyle(node);
    if (style.display !== "none" && style.visibility !== "hidden") {
      return true;
    }
  }
  const active = document.activeElement;
  return (
    active instanceof Element && Boolean(active.closest(MODAL_CONTENT_SELECTOR))
  );
}

function focusRegion(container: HTMLElement | null) {
  if (!container) return;
  const region =
    container.querySelector<HTMLElement>(
      ".register-table-scroll, ul.receipt-cards, ul.settings-list, .register-board-scroll, .ui-register",
    ) ?? container;
  if (!region.hasAttribute("tabindex")) {
    region.setAttribute("tabindex", "-1");
  }
  region.focus({ preventScroll: false });
}

/**
 * Recovers keyboard focus after a register row is deleted, revoked, or
 * restored and disappears on refetch. Moves focus to the next row at the
 * same position (its primary `.record-link` or first focusable control), else
 * the previous row, else the register table/list region. Skips recovery if
 * the user has already moved focus elsewhere.
 */
export function useRowFocusRecovery<T extends { id: string }>(
  rows: readonly T[],
  containerRef: RefObject<HTMLElement | null>,
  { paused = false }: { paused?: boolean } = {},
) {
  const indexMapRef = useRef(new Map<string, number>());
  const prevIndexMapRef = useRef(new Map<string, number>());
  const prevRowsRef = useRef<readonly T[] | null>(null);
  if (prevRowsRef.current !== rows) {
    prevIndexMapRef.current = indexMapRef.current;
    // Rows arrive from the network, so skip a missing row instead of throwing.
    indexMapRef.current = new Map(
      rows.flatMap((row, index): [string, number][] =>
        row ? [[row.id, index]] : [],
      ),
    );
    prevRowsRef.current = rows;
  }

  const pendingRef = useRef<PendingRecovery | null>(null);
  const [recoveryTick, setRecoveryTick] = useState(0);

  const hasPendingRowFocus = useCallback(() => pendingRef.current !== null, []);

  const recoverRowFocus = useCallback(
    (rowId: string) => {
      const index =
        indexMapRef.current.get(rowId) ??
        prevIndexMapRef.current.get(rowId) ??
        0;
      const rowEl = findRowElement(containerRef.current, rowId, index);
      const boardListEl =
        rowEl?.closest<HTMLElement>(".register-board-list") ?? null;
      const boardIndex =
        boardListEl && rowEl?.dataset.index !== undefined
          ? Number(rowEl.dataset.index)
          : 0;
      pendingRef.current = {
        id: rowId,
        index,
        rowEl,
        boardListEl,
        boardIndex: Number.isFinite(boardIndex) ? boardIndex : 0,
        armedAt: Date.now(),
      };
      setRecoveryTick((tick) => tick + 1);
    },
    [containerRef],
  );

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || paused) return;
    if (Date.now() - pending.armedAt > RECOVERY_TTL_MS) {
      pendingRef.current = null;
      return;
    }
    if (indexMapRef.current.has(pending.id)) {
      return;
    }

    let cancelled = false;
    let frameId = 0;
    let timeoutId = 0;
    let observer: MutationObserver | null = null;

    const cleanupListeners = () => {
      if (frameId) cancelAnimationFrame(frameId);
      if (timeoutId) window.clearTimeout(timeoutId);
      observer?.disconnect();
      document.removeEventListener("focusout", scheduleAttempt);
    };

    const attemptFocus = (): boolean => {
      if (cancelled || paused || !pendingRef.current) return true;
      if (indexMapRef.current.has(pending.id)) return true;
      if (hasActiveModal()) return false;

      const active = document.activeElement;
      const isBody =
        active === null ||
        active === document.body ||
        active === document.documentElement;
      const isInsideRemovedRow =
        pending.rowEl !== null &&
        active instanceof Node &&
        pending.rowEl.contains(active);

      if (!isBody && !isInsideRemovedRow) {
        pendingRef.current = null;
        return true;
      }

      const container = containerRef.current;
      let target: HTMLElement | null = null;

      if (pending.boardListEl?.isConnected) {
        const boardItems = Array.from(
          pending.boardListEl.querySelectorAll<HTMLElement>(
            ".register-board-item",
          ),
        );
        const boardTarget =
          boardItems[Math.min(pending.boardIndex, boardItems.length - 1)] ??
          null;
        if (boardTarget) {
          target = findRowPrimaryControl(boardTarget);
        }
      } else if (rows.length > 0 && container) {
        const targetIndex = Math.min(pending.index, rows.length - 1);
        const nextRow = rows[targetIndex];
        const rowEl = nextRow
          ? findRowElement(container, nextRow.id, targetIndex)
          : null;
        if (rowEl) {
          target = findRowPrimaryControl(rowEl);
        }
      }

      if (target) {
        target.focus({ preventScroll: false });
      } else {
        focusRegion(container);
      }

      pendingRef.current = null;
      return true;
    };

    function scheduleAttempt() {
      if (cancelled) return;
      if (frameId) cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        if (attemptFocus()) {
          cleanupListeners();
        }
      });
    }

    frameId = requestAnimationFrame(() => {
      frameId = 0;
      if (attemptFocus()) {
        cleanupListeners();
        return;
      }
      observer = new MutationObserver(scheduleAttempt);
      observer.observe(containerRef.current ?? document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "data-closed",
          "data-ending-style",
          "hidden",
          "inert",
        ],
      });
      document.addEventListener("focusout", scheduleAttempt);
      timeoutId = window.setTimeout(() => {
        if (!attemptFocus()) {
          pendingRef.current = null;
        }
        cleanupListeners();
      }, 1500);
    });

    return () => {
      cancelled = true;
      cleanupListeners();
    };
  }, [rows, paused, recoveryTick, containerRef]);

  return { recoverRowFocus, hasPendingRowFocus };
}
