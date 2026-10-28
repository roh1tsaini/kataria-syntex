import { useRef, useState } from "react";
import { CodeEntryForm } from "@/ui/components/code-entry-form";
import { DialogIconButton } from "@/ui/components/icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

export function QrApproveDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const busyRef = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busyRef.current) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="device-approval-dialog"
        initialFocus={titleRef}
      >
        <DialogHeader className="device-approval-header">
          <div>
            <DialogTitle ref={titleRef} tabIndex={-1}>
              Approve a device
            </DialogTitle>
            <DialogDescription>
              Sign in another device to your account.
            </DialogDescription>
          </div>
          <DialogIconButton className="device-approval-close" disabled={busy} />
        </DialogHeader>
        <div className="device-approval-body">
          <CodeEntryForm
            onBusyChange={(next) => {
              busyRef.current = next;
              setBusy(next);
            }}
            onDone={() => onOpenChange(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
