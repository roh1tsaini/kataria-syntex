import { useId, type ReactNode } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Button } from "@/ui/components/ui/button";
import { DialogIconButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";

export function JobField({
  label,
  value,
  onChange,
  numeric = false,
  error,
  description,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  numeric?: boolean;
  error?: string;
  description?: string;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={numeric ? "decimal" : undefined}
        maxLength={maxLength}
        aria-invalid={Boolean(error)}
        aria-describedby={
          error ? `${id}-error` : description ? `${id}-description` : undefined
        }
      />
      {description && (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

export function JobFormDialog({
  title,
  description,
  saving,
  onClose,
  onSubmit,
  submitLabel,
  children,
  footer,
}: {
  title: string;
  description: string;
  saving: boolean;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const formId = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="job-dialog gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="receipt-form-header">
          <div className="receipt-form-heading">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </div>
          <DialogIconButton className="receipt-form-close" disabled={saving} />
        </DialogHeader>
        <form
          id={formId}
          className="min-h-0 flex-1 overflow-y-auto"
          noValidate
          onSubmit={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            onSubmit();
          }}
        >
          <fieldset disabled={saving} className="job-form-content">
            {children}
          </fieldset>
        </form>
        <DialogFooter
          presentation="form"
          className="m-0 flex-wrap rounded-none"
        >
          {footer}
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <LoadingButton type="submit" form={formId} loading={saving}>
            {submitLabel}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function jobNumber(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}
