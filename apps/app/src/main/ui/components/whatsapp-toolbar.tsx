import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Menu } from "@base-ui/react/menu";
import {
  Check,
  ChevronDown,
  FileText,
  LogOut,
  PencilLine,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react";
import {
  getWhatsAppState,
  onWhatsAppState,
  whatsAppAccounts,
  type WhatsAppAccountResult,
  type WhatsAppPaneState,
  type WhatsAppState,
} from "@/lib/platform";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

const PRIMARY_ACCOUNT_ID = "default";
const LABEL_MAX = 40;

// ── Host state ──────────────────────────────────────────────────────────────

let hostState: WhatsAppState | null = null;
const hostListeners = new Set<() => void>();
let hostUnsubscribe: (() => void) | null = null;

function subscribeHost(listener: () => void) {
  hostListeners.add(listener);
  if (!hostUnsubscribe) {
    const set = (next: WhatsAppState | null) => {
      hostState = next;
      for (const notify of hostListeners) notify();
    };
    hostUnsubscribe = onWhatsAppState(set);
    void getWhatsAppState().then(
      (next) => {
        // A pushed state may already be newer than this first answer.
        if (next && !hostState) set(next);
      },
      () => undefined,
    );
  }
  return () => {
    hostListeners.delete(listener);
    if (hostListeners.size === 0) {
      hostUnsubscribe?.();
      hostUnsubscribe = null;
      hostState = null;
    }
  };
}

/** Desktop: the WhatsApp tab's accounts and status, pushed by the host. */
export function useWhatsAppHostState(): WhatsAppState | null {
  return useSyncExternalStore(
    subscribeHost,
    () => hostState,
    () => null,
  );
}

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
export function paneShown(pane: WhatsAppPaneState | null | undefined) {
  return pane === "ready" || pane === "signed-out";
}

export function waitingLabel(count: number, account: string): string {
  return count > 1
    ? `${count} challans waiting on ${account}`
    : `Challan waiting on ${account}`;
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

type ToolbarProps = {
  tabId: string;
  state: WhatsAppState | null;
  /** WhatsApp is hidden behind a menu or dialog. */
  covered: boolean;
  /** Hides WhatsApp before a menu or dialog from this toolbar paints. */
  onCover: (held: boolean) => void;
  /** Moves keyboard focus into WhatsApp; false when it is not on screen. */
  focusWhatsApp: () => Promise<boolean>;
  /** Tab past the last control, or Shift+Tab before the first one. */
  onTabOut: (direction: "forward" | "back") => void;
};

/** The WhatsApp tab's top bar: the account switcher on the left, a quiet
 *  note when files wait on another account, and Reload on the right. */
export function WhatsAppToolbar({
  tabId,
  state,
  covered,
  onCover,
  focusWhatsApp,
  onTabOut,
}: ToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const { confirm, dialog } = useConfirm();
  const [confirming, setConfirming] = useState(false);
  const accounts = state?.accounts ?? [];
  const active =
    accounts.find((account) => account.id === state?.activeAccountId) ??
    accounts[0];
  const busy = state?.busy ?? null;
  const pane = state?.paneState ?? state?.load ?? null;
  const loading = pane === "loading";
  const shown = paneShown(pane) && !covered;
  const statusText = PANE_STATUS[pane ?? "loading"];
  const activeLabel = active?.label ?? "Account 1";
  const waiting = state?.waiting ?? null;
  const waitingAccount =
    waiting && waiting.accountId !== state?.activeAccountId
      ? accounts.find((account) => account.id === waiting.accountId)
      : undefined;
  const atLimit = accounts.length >= (state?.maxAccounts ?? 1);

  // Keep WhatsApp hidden while any of this toolbar's popups are open.
  const held = menuOpen || renaming || confirming;
  useEffect(() => {
    onCover(held);
  }, [held, onCover]);
  useEffect(() => {
    if (!loading) setReloading(false);
  }, [loading]);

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
    if (!active) return;
    const primary = active.id === PRIMARY_ACCOUNT_ID;
    onCover(true);
    setConfirming(true);
    try {
      await confirm({
        title: primary
          ? `Forget the sign-in of ${active.label}?`
          : `Remove ${active.label}?`,
        description: primary
          ? `This PC signs out of WhatsApp for ${active.label} and shows a new QR code. Chats stay on the phone. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`
          : `This PC signs out of WhatsApp for ${active.label} and removes it from the list. Files waiting for it are discarded. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.`,
        confirmLabel: primary ? "Forget sign-in" : "Remove account",
        destructive: true,
        onConfirm: async () => {
          const ok = await run(
            () =>
              primary
                ? whatsAppAccounts.forget(tabId, active.id)
                : whatsAppAccounts.remove(tabId, active.id),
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
      <Menu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          // Hide WhatsApp before the menu paints over its canvas.
          if (open) onCover(true);
          setMenuOpen(open);
        }}
      >
        <Menu.Trigger
          className="whatsapp-account-pill"
          aria-label={`WhatsApp account: ${activeLabel}, ${statusText}. Change account`}
          title={`${activeLabel}: ${statusText}. Change WhatsApp account`}
          disabled={!state}
        >
          <span
            className="whatsapp-account-status"
            data-state={pane ?? "loading"}
            aria-hidden="true"
          />
          <span className="whatsapp-account-label">{activeLabel}</span>
          <ChevronDown aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="isolate z-50"
          >
            <Menu.Popup
              aria-label="WhatsApp accounts"
              data-slot="menu-content"
              className="ui-menu whatsapp-account-menu z-50 max-h-(--available-height) w-max max-w-[min(20rem,var(--available-width))] min-w-64 origin-(--transform-origin) overflow-y-auto rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground shadow-(--shadow-popover) outline-none"
            >
              <Menu.Group>
                <Menu.GroupLabel className="px-3 py-2 text-(length:--text-meta) font-medium text-muted-foreground">
                  WhatsApp accounts on this PC
                </Menu.GroupLabel>
                <Menu.RadioGroup
                  value={state?.activeAccountId ?? PRIMARY_ACCOUNT_ID}
                  onValueChange={(value) => {
                    if (typeof value === "string") switchTo(value);
                  }}
                >
                  {accounts.map((account) => (
                    <Menu.RadioItem
                      key={account.id}
                      value={account.id}
                      closeOnClick
                      disabled={busy !== null}
                      className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-none data-disabled:opacity-45 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-(--icon-size)"
                    >
                      <span className="grid size-(--icon-size) shrink-0 place-items-center">
                        <Menu.RadioItemIndicator>
                          <Check aria-hidden="true" />
                        </Menu.RadioItemIndicator>
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {account.label}
                      </span>
                      {waiting?.accountId === account.id && (
                        <span
                          className="whatsapp-menu-waiting"
                          title={waitingLabel(waiting.count, account.label)}
                        >
                          <FileText aria-hidden="true" />
                          Waiting
                        </span>
                      )}
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.Group>
              <Menu.Separator className="mx-1 my-1 h-(--border-w) bg-border" />
              <Menu.Item
                disabled={atLimit || busy !== null}
                className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-none data-disabled:opacity-45 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-(--icon-size)"
                onClick={addAccount}
              >
                <Plus aria-hidden="true" />
                {atLimit ? "Account limit reached" : "Add WhatsApp account"}
              </Menu.Item>
              <Menu.Item
                disabled={!active || busy !== null}
                className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-none data-disabled:opacity-45 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-(--icon-size)"
                onClick={() => {
                  onCover(true);
                  setRenaming(true);
                }}
              >
                <PencilLine aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  Rename {active?.label ?? "account"}
                </span>
              </Menu.Item>
              <Menu.Item
                disabled={!active || busy !== null}
                className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) text-destructive outline-none data-disabled:opacity-45 data-highlighted:bg-(--destructive-soft) [&_svg]:size-(--icon-size)"
                onClick={() => void signOutAccount()}
              >
                {active?.id === PRIMARY_ACCOUNT_ID ? (
                  <>
                    <LogOut aria-hidden="true" />
                    Forget sign-in
                  </>
                ) : (
                  <>
                    <Trash2 aria-hidden="true" />
                    Remove account
                  </>
                )}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>

      <div className="whatsapp-toolbar-context">
        {waiting && waitingAccount && (
          <div className="whatsapp-waiting-chip">
            <FileText aria-hidden="true" />
            <span
              className="whatsapp-waiting-text"
              title={waitingLabel(waiting.count, waitingAccount.label)}
            >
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
        title="Reload WhatsApp"
        disabled={!state || busy !== null}
        data-spinning={(reloading && loading) || undefined}
        onClick={reload}
      >
        <RotateCw aria-hidden="true" />
      </button>

      {active && (
        <RenameAccountDialog
          key={`${active.id}:${String(renaming)}`}
          open={renaming}
          label={active.label}
          busy={busy !== null}
          onOpenChange={setRenaming}
          onSave={(label) =>
            run(
              () => whatsAppAccounts.rename(tabId, active.id, label),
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
  const errorId = useId();
  const [value, setValue] = useState(label);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The dialog remounts for every open, so the name is selected once per
  // open and typing replaces it.
  const selected = useRef(false);
  const trimmed = value.replace(/\s+/g, " ").trim();
  const valid = trimmed.length > 0 && trimmed.length <= LABEL_MAX;
  const error = valid ? null : `Enter a name of 1 to ${LABEL_MAX} characters.`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || saving || busy) return;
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
      <DialogContent initialFocus={inputRef} className="max-w-sm">
        <form className="grid gap-5" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">Rename {label}</DialogTitle>
            <DialogDescription>
              A name for this WhatsApp account on this PC, such as the phone it
              belongs to.
            </DialogDescription>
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
              aria-describedby={error ? errorId : undefined}
            />
            <FieldError id={errorId}>{error}</FieldError>
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="touch-44"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <LoadingButton
              type="submit"
              className="touch-44"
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
