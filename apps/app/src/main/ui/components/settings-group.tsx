import { useId, type ReactNode, type Ref } from "react";
import { ChevronRight } from "lucide-react";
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
  tone = "default",
  stack = false,
  children,
}: {
  id?: string;
  label: string;
  labelId?: string;
  hint?: string;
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
