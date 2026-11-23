/** Toast sink — the app plugs in its notification stack (`configureToasts` in
 * main.tsx). app-core only raises events; it never renders. */

type ToastSink = {
  success(title: string, description?: string): void;
  error(title: string, description?: string): void;
  update(title: string, description?: string): void;
};

let sink: ToastSink | null = null;

export function configureToasts(next: ToastSink): void {
  sink = next;
}

export function toastSuccess(title: string, description?: string): void {
  sink?.success(title, description);
}

export function toastError(title: string, description?: string): void {
  sink?.error(title, description);
}

/** A saved record changed: edited details, a restored version. */
export function toastUpdate(title: string, description?: string): void {
  sink?.update(title, description);
}
