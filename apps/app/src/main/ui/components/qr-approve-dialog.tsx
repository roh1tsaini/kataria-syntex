import { useId, useRef, useState } from "react";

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
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

export function QrApproveDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const phone = useFormFactor();
  const scanSupported = useCameraScanSupported();
  const busyRef = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [subStep, setSubStep] = useState(!scanSupported);
  const [ready, setReady] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const formId = useId();
  const restart = () => {
    setSubStep(!scanSupported);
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
        <div className="device-approval-body">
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
