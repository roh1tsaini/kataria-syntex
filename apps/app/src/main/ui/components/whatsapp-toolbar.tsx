import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from "react";
import { ChevronDown, FileText, RefreshCw } from "lucide-react";
import {
  whatsAppAccounts,
  type WhatsAppAccountResult,
  type WhatsAppMenuAction,
  type WhatsAppMenuEntry,
  type WhatsAppMenuRequest,
  type WhatsAppPaneState,
  type WhatsAppState,
} from "@/lib/platform-whatsapp";
import { useWhatsAppOverlayMenu } from "@/ui/lib/whatsapp-menu";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { Input } from "@/ui/components/ui/input";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
export { WhatsAppLogo, useWhatsAppHostState } from "./whatsapp-host";

const PRIMARY_ACCOUNT_ID = "default";
const LABEL_MAX = 40;
const LABEL_ERROR = `Enter a name of 1 to ${LABEL_MAX} characters.`;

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

/** The WhatsApp tab's top bar: the account switcher on the left, a quiet
 *  note when files wait on another account, and Reload on the right. */
export function WhatsAppToolbar({
  toolbarRef,
  tabId,
  active,
  state,
  covered,
  onCover,
  focusWhatsApp,
  onTabOut,
}: ToolbarProps) {
  const [renaming, setRenaming] = useState(false);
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
  const atLimit = accounts.length >= (state?.maxAccounts ?? 1);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Every toolbar label rides the app's own tooltip on hover and keyboard
  // focus, never the browser's native bubble. Each control's aria-label
  // already names it, so the labels stay decorative.
  const accountTooltip = useTooltip(
    `${activeLabel}: ${statusText}. Change WhatsApp account`,
  );
  const waitingTooltip = useTooltip(
    waiting && waitingAccount
      ? waitingLabel(waiting.count, waitingAccount.label)
      : null,
  );
  const reloadTooltip = useTooltip("Reload WhatsApp");

  // Keep WhatsApp hidden while a dialog from this toolbar is open. The
  // account menu draws on the overlay view above WhatsApp, so it never hides
  // WhatsApp.
  const held = renaming || confirming;
  useEffect(() => {
    onCover(held);
  }, [held, onCover]);
  useEffect(() => {
    if (!loading) setReloading(false);
  }, [loading]);

  function accountMenuRequest(): Omit<WhatsAppMenuRequest, "menuId"> | null {
    const trigger = triggerRef.current;
    if (!state || !trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const entries: WhatsAppMenuEntry[] = [
      { type: "group-label", label: "WhatsApp accounts on this PC" },
      ...accounts.map((account): WhatsAppMenuEntry => ({
        type: "item",
        id: "select",
        value: account.id,
        label: account.label,
        checked: account.id === (state.activeAccountId ?? PRIMARY_ACCOUNT_ID),
        disabled: busy !== null,
        waiting: waiting?.accountId === account.id,
        waitingLabel:
          waiting?.accountId === account.id
            ? waitingLabel(waiting.count, account.label)
            : undefined,
        role: "menuitemradio",
      })),
      { type: "separator" },
      {
        type: "item",
        id: "add",
        label: atLimit ? "Account limit reached" : "Add WhatsApp account",
        icon: "plus",
        disabled: atLimit || busy !== null,
        addRow: !atLimit,
      },
      {
        type: "item",
        id: "rename",
        label: `Rename ${activeLabel}`,
        icon: "pencil",
        disabled: !activeAccount || busy !== null,
      },
      {
        type: "item",
        id: activeAccount?.id === PRIMARY_ACCOUNT_ID ? "forget" : "remove",
        label:
          activeAccount?.id === PRIMARY_ACCOUNT_ID
            ? "Forget sign-in"
            : "Remove account",
        icon: activeAccount?.id === PRIMARY_ACCOUNT_ID ? "logout" : "trash",
        disabled: !activeAccount || busy !== null,
        destructive: true,
      },
    ];
    return {
      model: { kind: "account", ariaLabel: "WhatsApp accounts", entries },
      anchor: {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      side: "bottom",
      align: "start",
      sideOffset: 6,
      collisionPadding: 12,
    };
  }

  function onAccountMenuAction(action: WhatsAppMenuAction) {
    switch (action.id) {
      case "select":
        if (action.value) switchTo(action.value);
        break;
      case "add":
        addAccount();
        break;
      case "rename":
        onCover(true);
        setRenaming(true);
        break;
      case "forget":
      case "remove":
        void signOutAccount();
        break;
    }
  }

  const accountMenu = useWhatsAppOverlayMenu({
    enabled: active && Boolean(state),
    triggerRef,
    buildRequest: accountMenuRequest,
    onAction: onAccountMenuAction,
  });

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

  function addAccount() {
    void run(
      () => whatsAppAccounts.add(tabId),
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

  async function signOutAccount() {
    if (!activeAccount) return;
    const primary = activeAccount.id === PRIMARY_ACCOUNT_ID;
    onCover(true);
    setConfirming(true);
    try {
      await confirm({
        title: primary
          ? `Forget the sign-in of ${activeAccount.label}?`
          : `Remove ${activeAccount.label}?`,
        description: primary
          ? `This PC signs out of WhatsApp for ${activeAccount.label} and shows a new QR code. Chats stay on the phone. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`
          : `This PC signs out of WhatsApp for ${activeAccount.label} and removes it from the list. Files waiting for it are discarded. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`,
        confirmLabel: primary ? "Forget sign-in" : "Remove account",
        destructive: true,
        onConfirm: async () => {
          const ok = await run(
            () =>
              primary
                ? whatsAppAccounts.forget(tabId, activeAccount.id)
                : whatsAppAccounts.remove(tabId, activeAccount.id),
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
      <button
        ref={triggerRef}
        type="button"
        className="whatsapp-account-pill"
        aria-label={`WhatsApp account: ${activeLabel}, ${statusText}. Change account`}
        aria-haspopup="menu"
        aria-expanded={accountMenu.open}
        data-popup-open={accountMenu.open ? "" : undefined}
        {...accountTooltip}
        onPointerDown={(event) => {
          accountTooltip.onPointerDown();
          accountMenu.onPointerDown();
          event.currentTarget.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          accountTooltip.onKeyDown(event);
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          accountMenu.openMenu();
        }}
        onClick={accountMenu.onClick}
        disabled={!state}
      >
        <span
          className="whatsapp-account-status"
          data-state={pane ?? "loading"}
          aria-hidden="true"
        />
        <span className="whatsapp-account-label">{activeLabel}</span>
        <ChevronDown aria-hidden="true" />
      </button>

      <div className="whatsapp-toolbar-context">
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
      </div>

      <button
        type="button"
        className="whatsapp-toolbar-icon"
        aria-label="Reload WhatsApp"
        {...reloadTooltip}
        disabled={!state || busy !== null}
        data-spinning={(reloading && loading) || undefined}
        onClick={reload}
      >
        <RefreshCw aria-hidden="true" />
      </button>

      {activeAccount && (
        <RenameAccountDialog
          key={`${activeAccount.id}:${String(renaming)}`}
          open={renaming}
          label={activeAccount.label}
          busy={busy !== null}
          onOpenChange={setRenaming}
          onSave={(label) =>
            run(
              () => whatsAppAccounts.rename(tabId, activeAccount.id, label),
              "Could not rename the WhatsApp account",
            )
          }
        />
      )}
      {dialog}
    </div>
  );
}

function RenameAccountDialog({
  open,
  label,
  busy,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  label: string;
  /** Attaching or clearing a sign-in: renaming waits for it. */
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (label: string) => Promise<boolean>;
}) {
  const inputId = useId();
  const [value, setValue] = useState(label);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The dialog remounts for every open, so the name is selected once per
  // open and typing replaces it.
  const selected = useRef(false);
  const trimmed = value.replace(/\s+/g, " ").trim();
  const valid = trimmed.length > 0 && trimmed.length <= LABEL_MAX;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || busy) return;
    if (!valid) {
      notifyFormErrors(LABEL_ERROR);
      return;
    }
    if (trimmed === label) {
      onOpenChange(false);
      return;
    }
    setSaving(true);
    const ok = await onSave(trimmed);
    setSaving(false);
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        initialFocus={inputRef}
        className="ui-compact-dialog ui-compact-dialog-sm"
        aria-describedby={undefined}
      >
        <form
          className="grid gap-(--overlay-padding)"
          onSubmit={(event) => void submit(event)}
        >
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">Rename {label}</DialogTitle>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={inputId}>Account name</FieldLabel>
            <Input
              ref={inputRef}
              id={inputId}
              value={value}
              maxLength={LABEL_MAX}
              autoComplete="off"
              spellCheck={false}
              onFocus={(event) => {
                if (selected.current) return;
                selected.current = true;
                event.currentTarget.select();
              }}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={!valid || undefined}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <LoadingButton
              type="submit"
              loading={saving}
              disabled={!valid || busy}
            >
              Save
            </LoadingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
