import { useSyncExternalStore } from "react";
import { registerDataCache } from "@kataria-syntex/app-core";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import { Button } from "@/ui/components/ui/button";

type ToastOptions = {
  description?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
};
type Notice = ToastOptions & {
  id: number;
  title: string;
  kind: "success" | "error" | "info";
};
let notices: Notice[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const emit = () => listeners.forEach((listener) => listener());
function dismiss(id?: number) {
  const ids = id === undefined ? notices.map((notice) => notice.id) : [id];
  ids.forEach((key) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
  });
  notices =
    id === undefined ? [] : notices.filter((notice) => notice.id !== id);
  emit();
}
function add(kind: Notice["kind"], title: string, options: ToastOptions = {}) {
  const id = ++nextId;
  notices = [...notices, { id, title, kind, ...options }];
  if (notices.length > 3) dismiss(notices[0].id);
  timers.set(
    id,
    setTimeout(
      () => dismiss(id),
      options.duration ?? (kind === "error" ? 8000 : 4000),
    ),
  );
  emit();
  return id;
}
export const toast = {
  success: (title: string, options?: ToastOptions) =>
    add("success", title, options),
  error: (title: string, options?: ToastOptions) =>
    add("error", title, options),
  info: (title: string, options?: ToastOptions) => add("info", title, options),
  dismiss,
};
registerDataCache(() => dismiss());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => notices;
export function Toaster() {
  const visible = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-area-inset-top)+var(--app-bar-h)+var(--space-inline))] z-50 flex flex-col items-center gap-2 px-4 md:inset-x-auto md:top-auto md:right-4 md:bottom-4 md:items-end"
    >
      {visible.map((notice) => {
        const Icon =
          notice.kind === "success"
            ? CheckCircle2
            : notice.kind === "error"
              ? CircleAlert
              : Info;
        return (
          <div
            key={notice.id}
            role={notice.kind === "error" ? "alert" : "status"}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-border bg-popover/90 p-3 text-popover-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-md"
          >
            <Icon
              aria-hidden="true"
              className={
                notice.kind === "success"
                  ? "mt-0.5 size-4.5 shrink-0 text-primary"
                  : notice.kind === "error"
                    ? "mt-0.5 size-4.5 shrink-0 text-destructive"
                    : "mt-0.5 size-4.5 shrink-0 text-muted-foreground"
              }
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold tracking-tight">
                {notice.title}
              </div>
              {notice.description && (
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {notice.description}
                </div>
              )}
              {notice.action && (
                <Button
                  size="xs"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    notice.action?.onClick();
                    dismiss(notice.id);
                  }}
                >
                  {notice.action.label}
                </Button>
              )}
            </div>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Dismiss notification"
              className="size-6 text-muted-foreground hover:text-foreground"
              onClick={() => dismiss(notice.id)}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
