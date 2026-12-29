import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Check, FileText, LogOut, PencilLine, Plus, Trash } from "lucide-react";
import type { WhatsAppPaneState, WhatsAppState } from "@/lib/platform-whatsapp";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { notifyFormErrors } from "@/ui/lib/form-errors";

const PRIMARY_ACCOUNT_ID = "default";
/** The edit slot of an account that does not exist yet. */
const NEW_ACCOUNT_ID = "new";
const LABEL_MAX = 40;
const LABEL_ERROR = `Enter a name of 1 to ${LABEL_MAX} characters.`;

type AccountSummary = WhatsAppState["accounts"][number];

type WhatsAppAccountsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  /** Opened from the keyboard, so the focus ring shows from the start. */
  openedByKeyboard: boolean;
  finalFocus?: RefObject<HTMLElement | null>;
  accounts: readonly AccountSummary[];
  activeAccountId: string;
  maxAccounts: number;
  paneState: WhatsAppPaneState | null;
  statusText: string;
  busy: boolean;
  waiting: WhatsAppState["waiting"];
  onSelect: (accountId: string) => void;
  onAdd: (label: string) => Promise<boolean>;
  onRename: (accountId: string, label: string) => Promise<boolean>;
  onRemoveOrForget: (account: AccountSummary) => void;
};

/** Desktop: the compact WhatsApp accounts popup. One row per saved account
 *  with in-place rename, remove/forget for the account in use, and Add
 *  account below the list, which asks for the name in the same form. */
export function WhatsAppAccountsDialog({
  open,
  onOpenChange,
  onOpenChangeComplete,
  openedByKeyboard,
  finalFocus,
  accounts,
  activeAccountId,
  maxAccounts,
  paneState,
  statusText,
  busy,
  waiting,
  onSelect,
  onAdd,
  onRename,
  onRemoveOrForget,
}: WhatsAppAccountsDialogProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [keyboard, setKeyboard] = useState(openedByKeyboard);
  const addRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const pencilRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocusId = useRef<string | null>(null);
  const atLimit = accounts.length >= maxAccounts;

  useEffect(() => {
    setKeyboard(open && openedByKeyboard);
    if (!open) {
      setEditingId(null);
      setSaving(false);
      pendingFocusId.current = null;
    }
  }, [open, openedByKeyboard]);

  // After cancelling or saving an inline edit, return focus to that row's
  // pencil icon button once the display row mounts again.
  useEffect(() => {
    if (editingId !== null || !pendingFocusId.current) return;
    const id = pendingFocusId.current;
    pendingFocusId.current = null;
    const target =
      id === NEW_ACCOUNT_ID ? addRef.current : pencilRefs.current.get(id);
    target?.focus({ preventScroll: true });
  }, [editingId]);

  const registerPencil = useCallback(
    (id: string, node: HTMLButtonElement | null) => {
      if (node) pencilRefs.current.set(id, node);
      else pencilRefs.current.delete(id);
    },
    [],
  );

  const startEdit = useCallback(
    (id: string) => {
      if (busy || saving) return;
      setEditingId(id);
    },
    [busy, saving],
  );

  const finishEdit = useCallback((id: string) => {
    pendingFocusId.current = id;
    setEditingId(null);
  }, []);

  async function save(action: () => Promise<boolean>): Promise<boolean> {
    if (saving || busy) return false;
    setSaving(true);
    try {
      return await action();
    } finally {
      setSaving(false);
    }
  }

  function onArrowNavigate(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    const key = event.key;
    if (
      key !== "ArrowDown" &&
      key !== "ArrowUp" &&
      key !== "Home" &&
      key !== "End"
    )
      return;
    const body = bodyRef.current;
    if (!body) return;
    const controls = Array.from(
      body.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    if (controls.length === 0) return;
    event.preventDefault();
    if (key === "Home") {
      controls[0]?.focus();
      return;
    }
    if (key === "End") {
      controls.at(-1)?.focus();
      return;
    }
    const index = controls.indexOf(document.activeElement as HTMLButtonElement);
    const delta = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      index < 0
        ? delta > 0
          ? 0
          : controls.length - 1
        : (index + delta + controls.length) % controls.length;
    controls[nextIndex]?.focus();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && saving) {
          details.cancel();
          return;
        }
        if (!next && details.reason === "escape-key" && editingId !== null) {
          details.cancel();
          finishEdit(editingId);
          return;
        }
        onOpenChange(next);
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent
        presentation="dialog"
        className="wa-accounts-dialog"
        aria-describedby={undefined}
        initialFocus={() => {
          const node = activeRowRef.current;
          return node && !node.disabled ? node : true;
        }}
        finalFocus={finalFocus}
        onKeyDownCapture={(event) => {
          if (event.key === "Tab" || event.key.startsWith("Arrow"))
            setKeyboard(true);
          if (event.key === "Escape" && editingId !== null) {
            event.preventDefault();
            event.stopPropagation();
            if (!saving) finishEdit(editingId);
          }
        }}
        onKeyDown={onArrowNavigate}
      >
        <DialogHeader>
          <DialogTitle>WhatsApp accounts</DialogTitle>
        </DialogHeader>
        <div
          ref={bodyRef}
          className="wa-accounts-body"
          data-keyboard={keyboard || undefined}
        >
          <div className="wa-accounts-list" role="list">
            {accounts.map((account) => {
              const isActive = account.id === activeAccountId;
              const accountWaiting =
                waiting && waiting.accountId === account.id
                  ? waiting.count > 1
                    ? `${waiting.count} challans waiting`
                    : "Challan waiting"
                  : null;
              return (
                <AccountRow
                  key={account.id}
                  account={account}
                  isActive={isActive}
                  paneState={isActive ? paneState : null}
                  statusText={isActive ? statusText : null}
                  waitingText={accountWaiting}
                  busy={busy}
                  editing={editingId === account.id}
                  saving={editingId === account.id && saving}
                  rowButtonRef={isActive ? activeRowRef : undefined}
                  registerPencil={registerPencil}
                  onSelect={() => {
                    if (isActive) {
                      onOpenChange(false);
                      return;
                    }
                    onSelect(account.id);
                    onOpenChange(false);
                  }}
                  onStartEdit={() => startEdit(account.id)}
                  onCancelEdit={() => finishEdit(account.id)}
                  onSaveEdit={async (label) => {
                    if (
                      label === account.label ||
                      (await save(() => onRename(account.id, label)))
                    )
                      finishEdit(account.id);
                  }}
                  onRemoveOrForget={() => onRemoveOrForget(account)}
                />
              );
            })}
          </div>
          <div className="wa-accounts-footer">
            {editingId === NEW_ACCOUNT_ID ? (
              <div className="wa-account-row" data-editing="true">
                <AccountNameForm
                  accountId={NEW_ACCOUNT_ID}
                  initialLabel=""
                  submitLabel="Add"
                  busy={busy}
                  saving={saving}
                  onCancel={() => finishEdit(NEW_ACCOUNT_ID)}
                  onSave={async (label) => {
                    if (await save(() => onAdd(label))) onOpenChange(false);
                  }}
                />
              </div>
            ) : (
              <Button
                ref={addRef}
                type="button"
                variant="ghost"
                shape="control"
                className="wa-accounts-add"
                disabled={atLimit || busy || saving}
                onClick={() => startEdit(NEW_ACCOUNT_ID)}
              >
                <Plus aria-hidden="true" />
                <span>{atLimit ? "Account limit reached" : "Add account"}</span>
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AccountRow({
  account,
  isActive,
  paneState,
  statusText,
  waitingText,
  busy,
  editing,
  saving,
  rowButtonRef,
  registerPencil,
  onSelect,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRemoveOrForget,
}: {
  account: AccountSummary;
  isActive: boolean;
  paneState: WhatsAppPaneState | null;
  statusText: string | null;
  waitingText: string | null;
  busy: boolean;
  editing: boolean;
  saving: boolean;
  rowButtonRef?: RefObject<HTMLButtonElement | null>;
  registerPencil: (id: string, node: HTMLButtonElement | null) => void;
  onSelect: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (label: string) => Promise<void>;
  onRemoveOrForget: () => void;
}) {
  const primary = account.id === PRIMARY_ACCOUNT_ID;
  const renameLabel = `Rename ${account.label}`;
  const removeLabel = primary ? "Forget sign-in" : `Remove ${account.label}`;
  const renameTooltip = useTooltip(renameLabel);
  const removeTooltip = useTooltip(removeLabel);

  if (editing) {
    return (
      <div className="wa-account-row" role="listitem" data-editing="true">
        <AccountNameForm
          accountId={account.id}
          initialLabel={account.label}
          submitLabel="Save"
          busy={busy}
          saving={saving}
          onCancel={onCancelEdit}
          onSave={onSaveEdit}
        />
      </div>
    );
  }

  return (
    <div
      className="wa-account-row"
      role="listitem"
      data-active={isActive || undefined}
    >
      <button
        ref={rowButtonRef}
        type="button"
        className="wa-account-row-main"
        aria-current={isActive ? "true" : undefined}
        disabled={busy}
        onClick={onSelect}
      >
        <span className="wa-account-row-text">
          <span className="wa-account-row-name">{account.label}</span>
          {(statusText || waitingText) && (
            <span className="wa-account-row-meta">
              {isActive && statusText && (
                <span className="wa-account-row-state">
                  <span
                    className="whatsapp-account-status"
                    data-state={paneState ?? "loading"}
                    aria-hidden="true"
                  />
                  <span>{statusText}</span>
                </span>
              )}
              {waitingText && (
                <span className="wa-account-row-waiting">
                  <FileText aria-hidden="true" />
                  <span>{waitingText}</span>
                </span>
              )}
            </span>
          )}
        </span>
        {isActive && (
          <Check className="wa-account-row-check" aria-hidden="true" />
        )}
      </button>
      <div className="wa-account-row-actions">
        {isActive && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            shape="control"
            className="text-muted-foreground hover:bg-(--destructive-soft) hover:text-destructive"
            aria-label={removeLabel}
            {...removeTooltip}
            disabled={busy}
            onClick={onRemoveOrForget}
          >
            {primary ? (
              <LogOut aria-hidden="true" />
            ) : (
              <Trash aria-hidden="true" />
            )}
          </Button>
        )}
        <Button
          ref={(node) => registerPencil(account.id, node)}
          type="button"
          variant="ghost"
          size="icon-sm"
          shape="control"
          aria-label={renameLabel}
          {...renameTooltip}
          disabled={busy}
          onClick={onStartEdit}
        >
          <PencilLine aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

/** The one form that names an account, new or saved. */
function AccountNameForm({
  accountId,
  initialLabel,
  submitLabel,
  busy,
  saving,
  onCancel,
  onSave,
}: {
  accountId: string;
  initialLabel: string;
  submitLabel: string;
  busy: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (label: string) => Promise<void>;
}) {
  const inputId = `wa-account-name-${accountId}`;
  const [value, setValue] = useState(initialLabel);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = useRef(false);
  const trimmed = value.replace(/\s+/g, " ").trim();
  const valid = trimmed.length > 0 && trimmed.length <= LABEL_MAX;

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    if (!selected.current) {
      selected.current = true;
      input.select();
    }
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || busy) return;
    if (!valid) {
      notifyFormErrors(LABEL_ERROR);
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    void onSave(trimmed);
  }

  return (
    <form className="wa-account-edit" onSubmit={submit}>
      <Field>
        <FieldLabel htmlFor={inputId} className="sr-only">
          Account name
        </FieldLabel>
        <Input
          ref={inputRef}
          id={inputId}
          value={value}
          placeholder="Account name"
          maxLength={LABEL_MAX}
          autoComplete="off"
          spellCheck={false}
          disabled={saving || busy}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !valid && !saving && !busy) {
              event.preventDefault();
              notifyFormErrors(LABEL_ERROR);
            }
          }}
          aria-invalid={(!valid && value !== initialLabel) || undefined}
        />
      </Field>
      <div className="wa-account-edit-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <LoadingButton
          type="submit"
          size="sm"
          loading={saving}
          disabled={!valid || busy}
        >
          {submitLabel}
        </LoadingButton>
      </div>
    </form>
  );
}
