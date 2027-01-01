/**
 * Shell seam: the one place the business core meets its host.
 *
 * app-core is shared by every shell (web, Electron desktop, Android).
 * Each shell configures it exactly once at boot with a PlatformAdapter that
 * answers "where am I, where is the bearer token, is the network up, where
 * does state persist". Nothing inside app-core touches window, document,
 * localStorage or navigator, so DOM differences are the adapter's problem.
 */

import type { PrintPaper } from "@kataria-syntex/shared/print-paper";

export type Host = "web" | "electron" | "android";

/** The adapter makes cache reads synchronous. Android hydrates its in-memory
 * view from Capacitor Preferences before the app starts. */
export interface CoreStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}

/** Electron's IPC transport (see apps/app/electron/preload.ts). When set,
 * api() routes every call through it instead of fetch. */
type DesktopTransport = (
  path: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  },
) => Promise<{
  status: number;
  body: unknown;
  headers: Record<string, string>;
}>;

/** A finished PDF as a host needs it: a name to show, a file name ending in
 *  `.pdf`, its paper and its bytes. */
export type HostPdf = {
  title: string;
  fileName: string;
  paper: PrintPaper;
  bytes: Uint8Array<ArrayBuffer>;
};

/** Where a host can send a PDF: its own share sheet, the app's WhatsApp tab or
 *  a file on this device. */
export type PdfShareTarget = "system" | "whatsapp" | "save";

/** `cancelled` when the person closed the share sheet or the save dialog. */
export type PdfShareResult = "done" | "cancelled";

export interface PlatformAdapter {
  host: Host;
  /** Absolute API origin, "" for same-origin web and the Vite dev proxy. */
  apiBaseUrl: string;
  /** Announced build version, sent as X-App-Version (drives the 426 gate). */
  appVersion: string;
  storage: CoreStorage;
  /** Encrypted bearer-token persistence. Web stores nothing (HttpOnly
   * cookie); Electron uses the OS keychain; Android uses a non-exportable
   * Android Keystore key through its native SecureToken plugin. */
  readToken(): Promise<string | null>;
  writeToken(token: string | null): Promise<void>;
  /** Connectivity change events; returns an unsubscribe function. */
  onNetworkChange(onChange: (online: boolean) => void): () => void;
  /** Electron IPC transport, unset on web and Android. */
  transport?: DesktopTransport;
  /** Cookie policy for fetch requests. Defaults to same-origin credentials. */
  fetchCredentials?: RequestCredentials;
  /** Platform identification and any credentials needed by this transport. */
  requestHeaders?(): Promise<Record<string, string>>;
  /** Opens the host print dialog for a PDF, on the PDF's own paper size. */
  printPdf(file: HostPdf): Promise<void>;
  /** Sends a PDF to one of the targets this host offers. */
  sharePdf(file: HostPdf, target: PdfShareTarget): Promise<PdfShareResult>;
}

let adapter: PlatformAdapter | null = null;

/** Wires the shell seam. Call once at boot, before any core call runs. */
export function configureCore(next: PlatformAdapter): void {
  adapter = next;
}

/** The configured adapter. Throws when a shell forgot to configure. */
export function core(): PlatformAdapter {
  if (!adapter) throw new Error("app-core used before configureCore()");
  return adapter;
}

export function printPdf(file: HostPdf): Promise<void> {
  return core().printPdf(file);
}

export function sharePdf(
  file: HostPdf,
  target: PdfShareTarget,
): Promise<PdfShareResult> {
  return core().sharePdf(file, target);
}
