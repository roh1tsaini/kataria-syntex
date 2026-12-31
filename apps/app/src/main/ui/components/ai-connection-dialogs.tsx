import { useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  aiConnectionNameSchema,
  type AiCode,
} from "@kataria-syntex/shared/ai-connections";
import { createAiConnection } from "@/lib/ai-connections-queries";
import { copyText } from "@/lib/platform";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/ai-connections.css";

/** Names a new connection. The name is what Logs and records will show. */
export function NewAiConnectionDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (code: AiCode) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  usePendingSaveGuard(saving);

  async function submit() {
    if (pending.current) return;
    const parsed = aiConnectionNameSchema.safeParse({ name });
    if (!parsed.success) {
      setInvalid(true);
      notifyFormErrors(parsed.error.issues[0]?.message ?? "Enter a name.");
      inputRef.current?.focus();
      return;
    }
    pending.current = true;
    setSaving(true);
    try {
      onCreated(await createAiConnection(parsed.data.name));
    } catch (error) {
      notifyFormErrors(friendlyError(error));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent presentation="form" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>New AI connection</DialogTitle>
          <DialogDescription>
            Name it after the person and the AI app. Logs show this name on
            everything it does.
          </DialogDescription>
        </DialogHeader>
        <form
          id={id}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void submit();
          }}
        >
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={`${id}-name`} required>
              Name
            </FieldLabel>
            <Input
              ref={inputRef}
              id={`${id}-name`}
              value={name}
              maxLength={60}
              autoComplete="off"
              placeholder="Rohit's Claude"
              required
              disabled={saving}
              aria-invalid={invalid}
              onChange={(event) => {
                setName(event.target.value);
                setInvalid(false);
              }}
            />
          </Field>
        </form>
        <DialogFooter className="ui-responsive-footer">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <LoadingButton type="submit" form={id} loading={saving}>
            Make code
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyText(value);
      setCopied(true);
    } catch {
      toastError(`Could not copy the ${label.toLowerCase()}`);
    }
  };
  return (
    <div className="ai-copy-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => void copy()}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/** The one window a connection's code appears in. Closing it drops the code. */
export function AiCodeDialog({
  issued,
  onClose,
}: {
  issued: AiCode;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent presentation="form" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Connect {issued.name}</DialogTitle>
        </DialogHeader>
        <ol className="ai-steps">
          <li>
            In Claude, open <strong>Settings</strong>, then{" "}
            <strong>Connectors</strong>, and add a custom connector.
          </li>
          <li>Paste the address and choose Connect.</li>
          <li>Type the code on the page that opens.</li>
        </ol>
        <dl className="ai-copy">
          <CopyRow label="Address" value={issued.address} />
          <CopyRow label="Code" value={issued.code} />
        </dl>
        <p className="ai-note">
          The code works once and ends {fmtDateTime(issued.expiresAt)}. It is
          not shown again. Whoever uses it can read, change and delete masters.
        </p>
        <DialogFooter className="ui-responsive-footer">
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
