import { useId, useRef, useState } from "react";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";

import { CodeEntryForm } from "@/ui/components/code-entry-form";
import { BackButton } from "@/ui/components/icon-button";
import { DialogIconButton } from "@/ui/components/dialog-icon-button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

export function QrApproveDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const phone = useFormFactor();
  const busyRef = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The approval form is the dialog's one scroller on a short window.
  const approvalRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(approvalRef);
  const [busy, setBusy] = useState(false);
  const [subStep, setSubStep] = useState(false);
  const [ready, setReady] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const formId = useId();
  const restart = () => {
    setSubStep(false);
    setReady(false);
    setFormKey((value) => value + 1);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busyRef.current) return;
        if (!next) restart();
        onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="device-approval-dialog"
        initialFocus={titleRef}
      >
        {phone ? (
          <SheetTopBar
            titleRef={titleRef}
            title="Sign in another device"
            back={
              subStep
                ? {
                    label: "Choose another method",
                    onClick: () => {
                      restart();
                      titleRef.current?.focus();
                    },
                    disabled: busy,
                    chevron: true,
                  }
                : {
                    label: "Close",
                    onClick: () => onOpenChange(false),
                    disabled: busy,
                  }
            }
            action={
              subStep
                ? {
                    label: "Approve device",
                    form: formId,
                    loading: busy,
                    disabled: !ready,
                  }
                : undefined
            }
          />
        ) : (
          <DialogHeader className="device-approval-header">
            {subStep && (
              <BackButton
                surface="overlay"
                label="Choose another method"
                className="device-approval-back"
                disabled={busy}
                onClick={() => {
                  restart();
                  titleRef.current?.focus();
                }}
              />
            )}
            <div>
              <DialogTitle ref={titleRef} tabIndex={-1}>
                Sign in another device
              </DialogTitle>
            </div>
            <DialogIconButton
              className="device-approval-close"
              disabled={busy}
            />
          </DialogHeader>
        )}
        <div
          ref={approvalRef}
          className="device-approval-body scroll-edge-fade-y"
        >
          <CodeEntryForm
            key={formKey}
            formId={formId}
            approveInBar={phone}
            onCanSubmitChange={phone ? setReady : undefined}
            onSubStepChange={setSubStep}
            onBusyChange={(next) => {
              busyRef.current = next;
              setBusy(next);
            }}
            onDone={() => {
              restart();
              onOpenChange(false);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
