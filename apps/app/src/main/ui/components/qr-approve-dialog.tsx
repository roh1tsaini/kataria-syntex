import { useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { CodeEntryForm } from "@/ui/components/code-entry-form";
import { DialogIconButton, IconButton } from "@/ui/components/icon-button";
import {
  Dialog,
  DialogContent,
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
  const [subStep, setSubStep] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busyRef.current) return;
        if (!next) {
          setSubStep(false);
          setFormKey((value) => value + 1);
        }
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
          {subStep && (
            <IconButton
              type="button"
              variant="outline"
              size="icon-sm"
              shape="circle"
              aria-label="Choose another method"
              title="Choose another method"
              className="device-approval-back text-foreground hover:bg-(--surface-hover)"
              disabled={busy}
              onClick={() => {
                setSubStep(false);
                setFormKey((value) => value + 1);
                titleRef.current?.focus();
              }}
            >
              <ChevronLeft className="-translate-x-px" aria-hidden="true" />
            </IconButton>
          )}
          <div>
            <DialogTitle ref={titleRef} tabIndex={-1}>
              Sign in another owner device
            </DialogTitle>
          </div>
          <DialogIconButton className="device-approval-close" disabled={busy} />
        </DialogHeader>
        <div className="device-approval-body">
          <CodeEntryForm
            key={formKey}
            onSubStepChange={setSubStep}
            onBusyChange={(next) => {
              busyRef.current = next;
              setBusy(next);
            }}
            onDone={() => {
              setSubStep(false);
              setFormKey((value) => value + 1);
              onOpenChange(false);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
