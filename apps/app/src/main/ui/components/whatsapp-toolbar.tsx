import { Suspense, useEffect, useRef, useState, type Ref } from "react";
import { ChevronDown, FileText, RotateCw } from "lucide-react";
import {
  whatsAppAccounts,
  type WhatsAppAccountResult,
  type WhatsAppPaneState,
  type WhatsAppState,
} from "@/lib/platform-whatsapp";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import { Spinner } from "@/ui/components/ui/spinner";
import { useTooltip } from "@/ui/components/ui/tooltip";

let accountsDialogLoaded = false;
const WhatsAppAccountsDialog = lazyRoute(() =>
  import("./whatsapp-accounts-dialog").then((module) => {
    accountsDialogLoaded = true;
    return { default: module.WhatsAppAccountsDialog };
  }),
);
warmLater(WhatsAppAccountsDialog.preload);

const PRIMARY_ACCOUNT_ID = "default";

// ── Copy ────────────────────────────────────────────────────────────────────

function accountError(result: WhatsAppAccountResult): string | null {
  if (result.ok) return null;
  switch (result.error) {
    case "busy":
      return "WhatsApp is busy attaching or signing out. Try again in a moment.";
    case "limit":
      return "This PC already keeps the most WhatsApp accounts it can. Remove one first.";
    case "invalid":
      return "Use a name of 1 to 40 characters.";
    case "not_found":
      return "That WhatsApp account is no longer on this PC.";
    case "failed":
      return "WhatsApp did not respond. Try again.";
  }
}

/** The active account's state in words, for the status dot's tooltip and
 *  accessible name. Green means signed in only. */
const PANE_STATUS: Record<WhatsAppPaneState, string> = {
  ready: "Signed in",
  "signed-out": "Sign in required",
  loading: "Opening",
  failed: "Could not load",
};

/** WhatsApp is on screen and can take keyboard focus: signed in, or showing
 *  its QR code. */
function paneShown(pane: WhatsAppPaneState | null | undefined) {
  return pane === "ready" || pane === "signed-out";
}

function waitingLabel(count: number, account: string): string {
  return count > 1
    ? `${count} challans waiting on ${account}`
    : `Challan waiting on ${account}`;
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

type ToolbarProps = {
  toolbarRef?: Ref<HTMLDivElement>;
  tabId: string;
  /** The WhatsApp tab is the selected tab. */
  active: boolean;
  state: WhatsAppState | null;
  /** WhatsApp is hidden behind a dialog or panel. */
  covered: boolean;
  /** Hides WhatsApp before a dialog from this toolbar paints. */
  onCover: (held: boolean) => void;
  /** Moves keyboard focus into WhatsApp; false when it is not on screen. */
  focusWhatsApp: () => Promise<boolean>;
  /** Tab past the last control, or Shift+Tab before the first one. */
  onTabOut: (direction: "forward" | "back") => void;
};

/** The WhatsApp tab's top bar: the account button and reload directly beside
 *  it on the left, the waiting-challan chip beside them when files wait on
 *  another account, and docked notices at the right end. */
export function WhatsAppToolbar({
  toolbarRef,
  tabId,
  state,
  covered,
  onCover,
  focusWhatsApp,
  onTabOut,
}: ToolbarProps) {
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [accountsPending, setAccountsPending] = useState(false);
  const [openedByKeyboard, setOpenedByKeyboard] = useState(false);
  const [accountsMounted, setAccountsMounted] = useState(false);
  const [accountsClosing, setAccountsClosing] = useState(false);
  const [accountsRetry, setAccountsRetry] = useState(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [reloading, setReloading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const { confirm, dialog } = useConfirm();
  const [confirming, setConfirming] = useState(false);
  const accounts = state?.accounts ?? [];
  const activeAccount =
    accounts.find((account) => account.id === state?.activeAccountId) ??
    accounts[0];
  const busy = state?.busy ?? null;
  const pane = state?.paneState ?? null;
  const loading = pane === "loading";
  const shown = paneShown(pane) && !covered;
  const statusText = PANE_STATUS[pane ?? "loading"];
  const activeLabel = activeAccount?.label ?? "Account 1";
  const waiting = state?.waiting ?? null;
  const waitingAccount =
    waiting && waiting.accountId !== state?.activeAccountId
      ? accounts.find((account) => account.id === waiting.accountId)
      : undefined;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Every toolbar label rides the app's own tooltip on hover and keyboard
  // focus, never the browser's native bubble. Each control's aria-label
  // already names it, so the labels stay decorative.
  const accountTooltip = useTooltip(
    `${activeLabel}: ${statusText}. Manage WhatsApp accounts`,
  );
  const waitingTooltip = useTooltip(
    waiting && waitingAccount
      ? waitingLabel(waiting.count, waitingAccount.label)
      : null,
  );
  const reloadTooltip = useTooltip("Reload WhatsApp");

  // Keep WhatsApp hidden from before the accounts popup paints until its exit
  // completes, and continuously through any confirmation dialog it opens.
  const held = accountsOpen || accountsClosing || confirming;
  useEffect(() => {
    onCover(held);
  }, [held, onCover]);
  useEffect(() => {
    if (!loading) setReloading(false);
  }, [loading]);

  function openAccounts(byKeyboard = false) {
    if (!state || accountsPending) return;
    setOpenedByKeyboard(byKeyboard);
    if (accountsDialogLoaded) {
      onCover(true);
      setAccountsMounted(true);
      setAccountsClosing(false);
      setAccountsOpen(true);
      return;
    }
    setAccountsPending(true);
    void WhatsAppAccountsDialog.preload()
      .then(() => {
        if (!mountedRef.current) return;
        onCover(true);
        setAccountsMounted(true);
        setAccountsClosing(false);
        setAccountsOpen(true);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        onCover(true);
        setAccountsMounted(true);
        setAccountsClosing(false);
        setAccountsOpen(true);
      })
      .finally(() => {
        if (mountedRef.current) setAccountsPending(false);
      });
  }

  function onAccountsOpenChange(next: boolean) {
    if (next) {
      openAccounts();
      return;
    }
    setAccountsClosing(true);
    setAccountsOpen(false);
  }

  function preloadAccounts() {
    void WhatsAppAccountsDialog.preload().catch(() => {});
  }

  async function run(
    action: () => Promise<WhatsAppAccountResult>,
    title: string,
  ): Promise<boolean> {
    let result: WhatsAppAccountResult;
    try {
      result = await action();
    } catch {
      result = { ok: false, error: "failed" };
    }
    const message = accountError(result);
    if (message) toast.error(title, { description: message });
    return result.ok;
  }

  function switchTo(accountId: string) {
    if (switching || accountId === state?.activeAccountId) return;
    setSwitching(true);
    void run(
      () => whatsAppAccounts.select(tabId, accountId),
      "Could not switch WhatsApp account",
    ).finally(() => setSwitching(false));
  }

  function addAccount(label: string) {
    return run(
      () => whatsAppAccounts.add(tabId, label),
      "Could not add a WhatsApp account",
    );
  }

  function reload() {
    if (busy || reloading) return;
    setReloading(true);
    void run(
      () => whatsAppAccounts.reload(tabId),
      "Could not reload WhatsApp",
    ).then((ok) => {
      if (!ok) setReloading(false);
    });
  }

  async function signOutAccount(account: WhatsAppState["accounts"][number]) {
    const primary = account.id === PRIMARY_ACCOUNT_ID;
    // Keep WhatsApp covered seamlessly while the accounts dialog closes and
    // the confirmation opens.
    onCover(true);
    setConfirming(true);
    setAccountsClosing(true);
    setAccountsOpen(false);
    try {
      await confirm({
        title: primary
          ? `Forget the sign-in of ${account.label}?`
          : `Remove ${account.label}?`,
        description: primary
          ? `This PC signs out of WhatsApp for ${account.label} and shows a new QR code. Chats stay on the phone. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`
          : `This PC signs out of WhatsApp for ${account.label} and removes it from the list. Files waiting for it are discarded. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`,
        confirmLabel: primary ? "Forget sign-in" : "Remove account",
        destructive: true,
        onConfirm: async () => {
          const ok = await run(
            () =>
              primary
                ? whatsAppAccounts.forget(tabId, account.id)
                : whatsAppAccounts.remove(tabId, account.id),
            primary
              ? "Could not forget the WhatsApp sign-in"
              : "Could not remove the WhatsApp account",
          );
          if (!ok) throw new Error("account_action_failed");
        },
      });
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="WhatsApp"
      className="whatsapp-toolbar"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Escape" && !event.defaultPrevented && shown) {
          event.preventDefault();
          void focusWhatsApp().catch(() => false);
          return;
        }
        if (event.key !== "Tab") return;
        // Focus leaves at the toolbar's edges: forward into WhatsApp when it
        // is on screen, back to the selected tab. Popups render elsewhere,
        // so their own Tab presses never match these edges.
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        );
        if (event.shiftKey && event.target === controls[0]) {
          event.preventDefault();
          onTabOut("back");
        } else if (
          !event.shiftKey &&
          shown &&
          event.target === controls.at(-1)
        ) {
          event.preventDefault();
          onTabOut("forward");
        }
      }}
    >
      <div className="whatsapp-toolbar-lead">
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="sm"
          shape="control"
          className="whatsapp-account-button"
          aria-label={`WhatsApp account: ${activeLabel}, ${statusText}. Manage accounts`}
          aria-haspopup="dialog"
          aria-expanded={accountsOpen}
          aria-busy={accountsPending || undefined}
          data-popup-open={accountsOpen ? "" : undefined}
          {...accountTooltip}
          onMouseEnter={preloadAccounts}
          onFocus={preloadAccounts}
          // A click made with Enter or Space carries no pointer detail.
          onClick={(event) => openAccounts(event.detail === 0)}
          disabled={!state || accountsPending}
        >
          <span
            className="whatsapp-account-status"
            data-state={pane ?? "loading"}
            aria-hidden="true"
          />
          <span className="whatsapp-account-label">{activeLabel}</span>
          {accountsPending ? (
            <Spinner aria-hidden />
          ) : (
            <ChevronDown aria-hidden="true" />
          )}
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          shape="control"
          className="whatsapp-toolbar-reload"
          aria-label="Reload WhatsApp"
          {...reloadTooltip}
          disabled={!state || busy !== null}
          data-spinning={(reloading && loading) || undefined}
          onClick={reload}
        >
          <RotateCw aria-hidden="true" />
        </Button>
      </div>

      {waiting && waitingAccount && (
        <div className="whatsapp-waiting-chip">
          <FileText aria-hidden="true" />
          <span className="whatsapp-waiting-text" {...waitingTooltip}>
            {waitingLabel(waiting.count, waitingAccount.label)}
          </span>
          <button
            type="button"
            className="whatsapp-waiting-switch"
            disabled={busy !== null || switching}
            onClick={() => switchTo(waitingAccount.id)}
          >
            Switch
          </button>
        </div>
      )}

      {accountsMounted && state && (
        <LazyLoadBoundary
          resetKey={accountsRetry}
          fallback={
            <LazyOverlayError
              open={accountsOpen}
              onOpenChange={(next) => {
                if (!next) {
                  setAccountsOpen(false);
                  setAccountsClosing(false);
                }
              }}
              title="WhatsApp accounts"
              onRetry={() => setAccountsRetry((value) => value + 1)}
            />
          }
        >
          <Suspense fallback={null}>
            <WhatsAppAccountsDialog
              open={accountsOpen}
              onOpenChange={onAccountsOpenChange}
              onOpenChangeComplete={(next) => {
                if (!next) setAccountsClosing(false);
              }}
              openedByKeyboard={openedByKeyboard}
              finalFocus={triggerRef}
              accounts={accounts}
              activeAccountId={state.activeAccountId ?? PRIMARY_ACCOUNT_ID}
              maxAccounts={state.maxAccounts}
              paneState={pane}
              statusText={statusText}
              busy={busy !== null}
              waiting={waiting}
              onSelect={switchTo}
              onAdd={addAccount}
              onRename={(accountId, label) =>
                run(
                  () => whatsAppAccounts.rename(tabId, accountId, label),
                  "Could not rename the WhatsApp account",
                )
              }
              onRemoveOrForget={(account) => void signOutAccount(account)}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
      {dialog}
    </div>
  );
}
