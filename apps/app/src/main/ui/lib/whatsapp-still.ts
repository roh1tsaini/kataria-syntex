import { useSyncExternalStore } from "react";
import { captureWhatsApp } from "@/lib/platform-whatsapp";

/**
 * The picture of WhatsApp that lies under WhatsApp itself. The host draws it
 * over the whole page, so it hides while a dialog is open; with this already
 * painted beneath, nothing on screen changes when it does. Kept in memory only
 * and dropped with the account or the tab it shows.
 */
let still: string | null = null;
let takenAt = 0;
let flight: Promise<void> | null = null;
/** Moves on when the picture is dropped, so a late capture is not shown. */
let generation = 0;
const listeners = new Set<() => void>();

function show(next: string | null): void {
  const previous = still;
  still = next;
  for (const notify of listeners) notify();
  // The page may still be painting the old picture in this frame.
  if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 1_000);
}

async function take(tabId: string): Promise<void> {
  const mine = generation;
  const bytes = await captureWhatsApp(tabId).catch(() => null);
  if (!bytes || mine !== generation) return;
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  const image = new Image();
  image.src = url;
  // Decoded first, so the swap is one paint and never an empty frame.
  const decoded = await image.decode().then(
    () => true,
    () => false,
  );
  if (!decoded || mine !== generation) {
    URL.revokeObjectURL(url);
    return;
  }
  takenAt = Date.now();
  show(url);
}

/** Takes a new picture unless the last one is younger than `maxAge`. */
export function refreshWhatsAppStill(tabId: string, maxAge = 0): Promise<void> {
  if (flight) return flight;
  if (still && Date.now() - takenAt < maxAge) return Promise.resolve();
  flight = take(tabId).finally(() => {
    flight = null;
  });
  return flight;
}

export function clearWhatsAppStill(): void {
  generation += 1;
  if (still) show(null);
}

export function useWhatsAppStill(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => still,
    () => null,
  );
}
