import { useId, type ReactNode, type Ref } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { FieldLabel } from "@/ui/components/ui/field";
import { Spinner } from "@/ui/components/ui/spinner";
import { cn } from "@/ui/lib/cn";
import "./settings-group.css";

/** One settings part: a quiet heading, an optional action, then one card. */
export function SettingsGroup({
  id,
  title,
  hint,
  className,
  children,
}: {
  id?: string;
  title?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      id={id}
      className={cn("settings-group", className)}
      aria-labelledby={title ? titleId : undefined}
    >
      {title && (
        <div className="settings-group-head">
          <h2 id={titleId} className="settings-group-title">
            {title}
          </h2>
        </div>
      )}
      <div className="settings-list">{children}</div>
      {hint && <p className="settings-group-hint">{hint}</p>}
    </section>
  );
}

/** One row: what it is on the left, its value or control on the right. */
export function SettingsRow({
  id,
  label,
  labelId,
  hint,
  hintId,
  tone = "default",
  stack = false,
  children,
}: {
  id?: string;
  label: string;
  labelId?: string;
  hint?: string;
  /** Ties the hint to the control it explains. */
  hintId?: string;
  tone?: "default" | "error";
  /** A wide control takes its own line where the pane is narrow. */
  stack?: boolean;
  children?: ReactNode;
}) {
  return (
    <div id={id} className="settings-row" data-stack={stack || undefined}>
      <div className="settings-row-main">
        <p id={labelId} className="settings-row-title">
          {label}
        </p>
        {hint && (
          <p
            id={hintId}
            className="settings-row-hint"
            role={tone === "error" ? "alert" : undefined}
          >
            {hint}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

/**
 * One setting that is typed: its label on the left, its field on the right at
 * the one width every field has, or under the label where the pane is narrow.
 * `children` gets what ties the field to its label, hint and error.
 */
export function SettingsField({
  id,
  fieldId,
  label,
  hint,
  error,
  required = false,
  wide = false,
  children,
}: {
  /** What a search hit scrolls to. */
  id?: string;
  fieldId: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Long text takes the whole row under its label. */
  wide?: boolean;
  children: (field: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: true;
  }) => ReactNode;
}) {
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy =
    [hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div
      id={id}
      className="settings-row settings-field"
      data-wide={wide || undefined}
    >
      <div className="settings-row-main">
        <FieldLabel
          htmlFor={fieldId}
          required={required}
          className="settings-row-title"
        >
          {label}
        </FieldLabel>
        {hint && (
          <p id={hintId} className="settings-row-hint">
            {hint}
          </p>
        )}
      </div>
      <div className="settings-field-control">
        {children({
          id: fieldId,
          "aria-describedby": describedBy,
          "aria-invalid": error ? true : undefined,
        })}
        {error && (
          <p id={errorId} className="settings-field-error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A row that opens something of its own. The whole row is the target: a button
 * with a chevron, or one that says what comes first, such as `Set up`. Without
 * `onOpen` it only states its name and hint.
 */
export function SettingsOpenRow({
  id,
  label,
  hint,
  action,
  waiting = false,
  onOpen,
}: {
  id?: string;
  label: ReactNode;
  hint: ReactNode;
  action?: string;
  /** A loading frame: it looks as it will, and opens nothing yet. */
  waiting?: boolean;
  onOpen?: () => void;
}) {
  const words = (
    <span className="settings-row-main">
      <span className="settings-row-title">{label}</span>
      <span className="settings-row-hint">{hint}</span>
    </span>
  );
  const chevron = <ChevronRight className="settings-row-chevron" aria-hidden />;
  if (!onOpen)
    return (
      <div id={id} className="settings-row">
        {words}
        {waiting && chevron}
      </div>
    );
  if (action)
    return (
      <div
        id={id}
        className="settings-row settings-action-row settings-cover-row"
      >
        {words}
        <Button
          size="sm"
          variant="outline"
          className="settings-row-cover"
          aria-label={typeof label === "string" ? `${action} ${label}` : action}
          onClick={onOpen}
        >
          {action}
        </Button>
      </div>
    );
  return (
    <button
      type="button"
      id={id}
      className="settings-row settings-action-row"
      onClick={onOpen}
    >
      {words}
      {chevron}
    </button>
  );
}

/** The last row of a list that can grow. */
export function SettingsAddRow({
  id,
  label,
  onAdd,
}: {
  id?: string;
  label: string;
  /** Left out by a loading frame. */
  onAdd?: () => void;
}) {
  return (
    <button
      type="button"
      id={id}
      className="settings-row settings-action-row settings-add-row"
      disabled={!onAdd}
      onClick={onAdd}
    >
      <span className="settings-row-main settings-row-title">{label}</span>
      <Plus className="settings-row-chevron" aria-hidden />
    </button>
  );
}

/** The whole row is one button, for the action a group exists to offer. */
export function SettingsActionRow({
  ref,
  id,
  icon,
  label,
  hint,
  destructive = false,
  busy = false,
  onClick,
  onPointerEnter,
  onFocus,
}: {
  ref?: Ref<HTMLButtonElement>;
  id?: string;
  icon: ReactNode;
  label: string;
  hint?: string;
  destructive?: boolean;
  busy?: boolean;
  onClick: () => void;
  onPointerEnter?: () => void;
  onFocus?: () => void;
}) {
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      className="settings-row settings-action-row"
      data-tone={destructive ? "destructive" : undefined}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      onFocus={onFocus}
    >
      <SettingsTile>{busy ? <Spinner aria-hidden /> : icon}</SettingsTile>
      <span className="settings-row-main">
        <span className="settings-row-title">{label}</span>
        {hint && <span className="settings-row-hint">{hint}</span>}
      </span>
      {!destructive && (
        <ChevronRight className="settings-row-chevron" aria-hidden />
      )}
    </button>
  );
}

/** The tinted square that carries a row's icon. */
export function SettingsTile({ children }: { children: ReactNode }) {
  return (
    <span className="settings-tile" aria-hidden="true">
      {children}
    </span>
  );
}
