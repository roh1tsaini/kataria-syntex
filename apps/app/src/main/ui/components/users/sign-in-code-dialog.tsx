import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { formatLoginCode } from "@kataria-syntex/shared/auth-core";
import type { IssuedCode } from "@kataria-syntex/shared/users";
import { CodeText } from "@/ui/components/code-input";
import { CopyButton } from "@/ui/components/copy-button";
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
  const code = formatLoginCode(issued.code);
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
          <CopyButton text={code} what="code" />
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
