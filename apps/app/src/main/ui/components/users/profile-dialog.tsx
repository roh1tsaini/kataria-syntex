import { useId, useRef, useState } from "react";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import { profileInputSchema } from "@kataria-syntex/shared/users";
import {
  PHONE_INCOMPLETE_MESSAGE,
  samePhone,
  toPhone,
} from "@kataria-syntex/shared/phone";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastUpdate } from "@kataria-syntex/app-core/toast";
import { saveOwnProfile } from "@/lib/users-queries";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { PhoneInput } from "@/ui/components/phone-field";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { userFieldErrors } from "./user-text";

/** The signed-in person's own name, phone and email, over Settings. */
export function ProfileDialog({
  user,
  onClose,
}: {
  user: AuthUser;
  onClose: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(() => user.phone ?? "");
  const [email, setEmail] = useState(user.email ?? "");
  const [errors, setErrors] = useState(userFieldErrors([]));
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const { confirm, dialog } = useConfirm();
  usePendingSaveGuard(saving);

  async function submit() {
    if (pending.current) return;
    const rawPhone = phone.trim();
    const normalizedPhone = rawPhone ? toPhone(rawPhone) : null;
    const parsed = profileInputSchema.safeParse({
      name,
      phone: rawPhone ? (normalizedPhone ?? rawPhone) : null,
      email: email.trim() || null,
    });
    if (!parsed.success || (rawPhone && !normalizedPhone)) {
      const next = parsed.success ? {} : userFieldErrors(parsed.error.issues);
      if (rawPhone && !normalizedPhone) next.phone = PHONE_INCOMPLETE_MESSAGE;
      setErrors(next);
      notifyFormErrors(
        Object.values(next).some(Boolean) ? next : "Check the form fields.",
      );
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setErrors({});
    try {
      // A new phone number or email ends every session, this one included.
      const signsOut =
        !samePhone(parsed.data.phone, user.phone) ||
        parsed.data.email !== user.email;
      if (
        signsOut &&
        !(await confirm({
          title: "Sign out everywhere?",
          description:
            "A new phone number or email signs you out on every device. Sign in again with the new one.",
          confirmLabel: "Save",
        }))
      )
        return;
      setSaving(true);
      await saveOwnProfile(parsed.data);
      toastUpdate("Details saved");
      onClose();
      // Reads the new name, or finds the session ended and shows sign-in.
      await useAuth.getState().bootstrap();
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
          <DialogTitle>Edit profile</DialogTitle>
        </DialogHeader>
        <form
          ref={formRef}
          id={id}
          noValidate
          className="-mx-(--focus-room) min-h-0 overflow-y-auto px-(--focus-room) pb-(--sheet-keyboard-pad)"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void submit();
          }}
        >
          <fieldset disabled={saving} className="grid gap-(--space-4)">
            <Field data-invalid={Boolean(errors.name)}>
              <FieldLabel htmlFor={`${id}-name`} required>
                Name
              </FieldLabel>
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={100}
                autoComplete="name"
                required
                aria-invalid={Boolean(errors.name)}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field data-invalid={Boolean(errors.phone)}>
              <FieldLabel htmlFor={`${id}-phone`}>Phone</FieldLabel>
              <PhoneInput
                id={`${id}-phone`}
                value={phone}
                aria-invalid={Boolean(errors.phone)}
                onValueChange={setPhone}
              />
            </Field>
            <Field data-invalid={Boolean(errors.email)}>
              <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
              <Input
                id={`${id}-email`}
                type="email"
                value={email}
                maxLength={200}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(errors.email)}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
          </fieldset>
        </form>
        <DialogFooter className="ui-responsive-footer">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <LoadingButton type="submit" form={id} loading={saving}>
            Save changes
          </LoadingButton>
        </DialogFooter>
        {dialog}
      </DialogContent>
    </Dialog>
  );
}
