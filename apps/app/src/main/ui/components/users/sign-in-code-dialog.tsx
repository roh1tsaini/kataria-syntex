import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { toastError } from "@kataria-syntex/app-core/toast";
import { formatLoginCode } from "@kataria-syntex/shared/auth-core";
import type { IssuedCode } from "@kataria-syntex/shared/users";
import { copyText } from "@/lib/platform";
import { CodeText } from "@/ui/components/code-input";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

/**
 * The one screen a created code appears on. Closing it drops the code: it is
 * held only in the state that renders this dialog.
 */
export function SignInCodeDialog({
  name,
  issued,
  onClose,
}: {
  name: string;
  issued: IssuedCode;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const code = formatLoginCode(issued.code);
  const copy = async () => {
    try {
      await copyText(code);
      setCopied(true);
    } catch {
      toastError("Could not copy the code");
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="ui-compact-dialog">
        <DialogHeader>
          <DialogTitle>Sign-in code for {name}</DialogTitle>
          <DialogDescription>
            Call the person on their saved number. They enter their phone or
            email as usual, then type this code.
          </DialogDescription>
        </DialogHeader>
        <CodeText className="user-code" code={code} />
        <p className="user-code-expiry">
          Works once. Expires {fmtDateTime(issued.expiresAt)}.
        </p>
        <DialogFooter className="ui-responsive-footer">
          <Button variant="outline" onClick={() => void copy()}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
