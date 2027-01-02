import { useId, useRef, useState } from "react";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  ACCESS_LEVELS,
  NO_ACCESS,
  USER_ROLE_LABELS,
  type AccessLevel,
  type StaffAccess,
} from "@kataria-syntex/shared/access";
import {
  userInputSchema,
  type ManagedUser,
  type UserInput,
} from "@kataria-syntex/shared/users";
import {
  PHONE_INCOMPLETE_MESSAGE,
  samePhone,
  toPhone,
} from "@kataria-syntex/shared/phone";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess, toastUpdate } from "@kataria-syntex/app-core/toast";
import { readUser, saveUser } from "@/lib/users-queries";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { PhoneInput } from "@/ui/components/phone-field";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { Switch } from "@/ui/components/ui/switch";
import "@/ui/components/settings-group.css";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { rebaseDraft, useSettingsDraft } from "@/ui/hooks/use-settings-draft";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { userFieldErrors } from "./user-text";

/** The server's role choice; the developer is never edited here. */
type Role = UserInput["role"];

type Draft = {
  name: string;
  phone: string;
  email: string;
  role: Role;
  access: StaffAccess;
};

/** The same level everywhere. */
function everywhere(level: AccessLevel, access: StaffAccess): StaffAccess {
  const next = { ...access };
  for (const area of ACCESS_AREAS) next[area] = level;
  return next;
}

function draftOf(user: ManagedUser | null): Draft {
  return {
    name: user?.name ?? "",
    phone: user?.phone ?? "",
    email: user?.email ?? "",
    role: user?.role === "admin" ? "admin" : "staff",
    access: user?.role === "staff" ? user.access : NO_ACCESS,
  };
}

/** What a save sends for these fields. */
function inputOf(draft: Draft): UserInput {
  const phone = draft.phone.trim();
  return {
    name: draft.name,
    phone: phone ? (toPhone(phone) ?? phone) : null,
    email: draft.email.trim() || null,
    role: draft.role,
    access: draft.role === "admin" ? NO_ACCESS : draft.access,
  };
}

export function UserFormPage({
  user,
  onBack,
  onSaved,
}: {
  /** Null adds a new person. */
  user: ManagedUser | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  // Only the developer may make or keep admins.
  const developer = useAuth((state) => state.user?.role === "developer");
  const [errors, setErrors] = useState(userFieldErrors([]));
  const [saving, setSaving] = useState(false);
  const {
    initial,
    draft,
    dirty,
    change: set,
  } = useSettingsDraft<Draft>(draftOf(user), saving);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const id = useId();
  const { confirm, dialog: confirmDialog } = useConfirm();
  usePendingSaveGuard(saving);
  const { requestBack, dialog } = useDiscardGuard(dirty, onBack);
  const setAccess = (patch: Partial<StaffAccess>) =>
    set({ access: { ...draft.access, ...patch } });

  async function submit() {
    if (pending.current) return;
    const input = inputOf(draft);
    const parsed = userInputSchema.safeParse(input);
    const badPhone = input.phone !== null && !toPhone(input.phone);
    if (!parsed.success || badPhone) {
      const next = parsed.success ? {} : userFieldErrors(parsed.error.issues);
      if (badPhone) next.phone = PHONE_INCOMPLETE_MESSAGE;
      setErrors(next);
      const messages = Object.values(next);
      notifyFormErrors(messages.length ? messages : "Check the form fields.");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setErrors({});
    try {
      // A new phone number or email ends every session the person has.
      const signsOut =
        user !== null &&
        (!samePhone(parsed.data.phone, user.phone) ||
          parsed.data.email !== user.email);
      if (
        signsOut &&
        !(await confirm({
          title: `Sign ${user.name} out everywhere?`,
          description:
            "Changing the phone number or email signs them out on every device.",
          confirmLabel: "Save",
        }))
      )
        return;
      setSaving(true);
      // Someone else may have saved this person since the form was filled.
      const latest = user ? await readUser(user.id) : undefined;
      await saveUser(
        latest
          ? rebaseDraft(inputOf(initial), parsed.data, inputOf(draftOf(latest)))
          : parsed.data,
        user?.id ?? null,
      );
      if (user) toastUpdate("Details saved");
      else toastSuccess(`${parsed.data.name} added`);
      onSaved();
    } catch (error) {
      notifyFormErrors(friendlyError(error));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const contactInvalid = Boolean(errors.phone);
  return (
    <WorkPage
      id="user-form"
      width="form"
      title={user ? "Edit user" : "Add user"}
      name={user?.name}
      onBack={requestBack}
      backDisabled={saving}
      actions={
        <LoadingButton type="submit" form={formId} loading={saving}>
          {user ? "Save changes" : "Add user"}
        </LoadingButton>
      }
    >
      <form
        ref={formRef}
        id={formId}
        noValidate
        className="work-page-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving} className="work-page-form">
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor={`${id}-name`} required>
              Name
            </FieldLabel>
            <Input
              id={`${id}-name`}
              value={draft.name}
              maxLength={100}
              autoComplete="off"
              required
              aria-invalid={Boolean(errors.name)}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <div className="user-contact">
            <div className="job-field-grid">
              <Field data-invalid={contactInvalid}>
                <FieldLabel htmlFor={`${id}-phone`}>Phone</FieldLabel>
                <PhoneInput
                  id={`${id}-phone`}
                  value={draft.phone}
                  aria-invalid={contactInvalid}
                  aria-describedby={`${id}-contact`}
                  onValueChange={(phone) => set({ phone })}
                />
              </Field>
              <Field data-invalid={Boolean(errors.email) || contactInvalid}>
                <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
                <Input
                  id={`${id}-email`}
                  type="email"
                  value={draft.email}
                  maxLength={200}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={Boolean(errors.email) || contactInvalid}
                  aria-describedby={`${id}-contact`}
                  onChange={(event) => set({ email: event.target.value })}
                />
              </Field>
            </div>
            <p id={`${id}-contact`} className="user-hint">
              Give a phone number, an email or both. They sign in with it.
            </p>
          </div>

          {developer ? (
            <Field>
              <FieldLabel id={`${id}-role`}>Role</FieldLabel>
              <Choice
                labelledBy={`${id}-role`}
                options={["staff", "admin"] as const}
                labels={USER_ROLE_LABELS}
                value={draft.role}
                onChange={(role) => set({ role })}
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
              <Input
                id={`${id}-role`}
                className="user-locked"
                value={USER_ROLE_LABELS.staff}
                readOnly
              />
            </Field>
          )}

          <section className="user-access" aria-labelledby={`${id}-access`}>
            <div className="user-access-head">
              <h2 id={`${id}-access`} className="sub-title">
                Access
              </h2>
              {draft.role === "staff" && (
                <div className="user-access-presets">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      set({ access: everywhere("view", draft.access) })
                    }
                  >
                    View everything
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      set({ access: everywhere("edit", draft.access) })
                    }
                  >
                    Edit everything
                  </Button>
                </div>
              )}
            </div>
            {draft.role === "admin" ? (
              <p className="user-hint">Admins can do everything.</p>
            ) : (
              <div className="settings-list">
                {ACCESS_AREAS.map((area) => (
                  <div key={area} className="settings-list-row">
                    <p
                      id={`${id}-${area}`}
                      className="settings-list-title settings-list-main"
                    >
                      {ACCESS_AREA_LABELS[area]}
                    </p>
                    <Choice
                      labelledBy={`${id}-${area}`}
                      options={ACCESS_LEVELS}
                      labels={ACCESS_LEVEL_LABELS}
                      value={draft.access[area]}
                      onChange={(level) => setAccess({ [area]: level })}
                    />
                  </div>
                ))}
                <div className="settings-list-row">
                  <div className="settings-list-main">
                    <p id={`${id}-delete`} className="settings-list-title">
                      Can delete and restore
                    </p>
                    <p className="settings-list-meta">
                      Works in areas set to Edit.
                    </p>
                  </div>
                  <Switch
                    aria-labelledby={`${id}-delete`}
                    checked={draft.access.delete}
                    onCheckedChange={(next) => setAccess({ delete: next })}
                  />
                </div>
              </div>
            )}
          </section>
        </fieldset>
      </form>
      {dialog}
      {confirmDialog}
    </WorkPage>
  );
}

/** A short either/or as the shared segmented control. */
function Choice<Value extends string>({
  labelledBy,
  options,
  labels,
  value,
  onChange,
}: {
  labelledBy: string;
  options: readonly Value[];
  labels: Readonly<Record<Value, string>>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <SlidingChoiceGroup
      role="group"
      aria-labelledby={labelledBy}
      className="segmented-choice user-choice"
    >
      {options.map((option) => (
        <Button
          key={option}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === option}
          data-choice-item=""
          onClick={() => onChange(option)}
        >
          <SlidingChoiceIndicator active={value === option} />
          {labels[option]}
        </Button>
      ))}
    </SlidingChoiceGroup>
  );
}
