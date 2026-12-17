/**
 * Tactile feedback across Android (@capacitor/haptics) and every web or
 * Electron shell exposing navigator.vibrate, whatever its pointer type. Hosts
 * without vibration hardware stay silent. Host detection stays in
 * `platform.ts`; this module imports it.
 */
import { isHapticsEnabled } from "@/ui/lib/appearance";
import { detectHost, loadOnce } from "./platform";

const capacitorHaptics = loadOnce(() => import("@capacitor/haptics"));

type HapticDescriptor = {
  runAndroid: (mod: typeof import("@capacitor/haptics")) => Promise<void>;
  webPattern: number | number[];
  routine: boolean;
};

const HAPTICS = {
  tap: {
    runAndroid: ({ Haptics, ImpactStyle }) =>
      Haptics.impact({ style: ImpactStyle.Light }),
    webPattern: 10,
    routine: true,
  },
  impact: {
    runAndroid: ({ Haptics, ImpactStyle }) =>
      Haptics.impact({ style: ImpactStyle.Medium }),
    webPattern: 18,
    routine: true,
  },
  success: {
    runAndroid: ({ Haptics, NotificationType }) =>
      Haptics.notification({ type: NotificationType.Success }),
    webPattern: [12, 40, 12],
    routine: false,
  },
  warning: {
    runAndroid: ({ Haptics, NotificationType }) =>
      Haptics.notification({ type: NotificationType.Warning }),
    webPattern: [16, 40, 16],
    routine: false,
  },
  error: {
    runAndroid: ({ Haptics, NotificationType }) =>
      Haptics.notification({ type: NotificationType.Error }),
    webPattern: [20, 45, 20, 45, 20],
    routine: false,
  },
} satisfies Record<string, HapticDescriptor>;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
  );
}

function triggerHaptic(descriptor: HapticDescriptor): void {
  try {
    if (!isHapticsEnabled()) return;
    if (descriptor.routine && prefersReducedMotion()) return;
    const host = detectHost();
    if (host === "android") {
      void capacitorHaptics()
        .then((mod) => descriptor.runAndroid(mod))
        .catch(() => {
          // Haptic hardware or bridge may be unavailable; feedback is best-effort.
        });
      return;
    }
    if (
      typeof navigator === "undefined" ||
      typeof navigator.vibrate !== "function"
    ) {
      return;
    }
    // Chromium logs a console intervention when vibrate() runs before any user
    // gesture; stay silent until the first interaction, and keep working on
    // shells whose navigator has no userActivation at all.
    if (
      navigator.userActivation &&
      navigator.userActivation.hasBeenActive === false
    ) {
      return;
    }
    navigator.vibrate(descriptor.webPattern);
  } catch {
    // Fire-and-forget: never throw from haptic feedback.
  }
}

/** Whether this shell can vibrate at all: Android always can, web and
 *  Electron only when the browser exposes navigator.vibrate. */
export function supportsHaptics(): boolean {
  if (detectHost() === "android") return true;
  return (
    typeof navigator !== "undefined" && typeof navigator.vibrate === "function"
  );
}

/** Light tactile tick for keypad taps and routine controls. */
export function hapticTap(): void {
  triggerHaptic(HAPTICS.tap);
}

/** Firmer tactile impact for primary calculation or commit actions. */
export function hapticImpact(): void {
  triggerHaptic(HAPTICS.impact);
}

/** Confirmation pulse for completed scans, saves and clipboard copies. */
export function hapticSuccess(): void {
  triggerHaptic(HAPTICS.success);
}

/** Caution pulse for destructive confirmations and scan warnings. */
export function hapticWarning(): void {
  triggerHaptic(HAPTICS.warning);
}

/** Distinct error buzz for validation failures and error alerts. */
export function hapticError(): void {
  triggerHaptic(HAPTICS.error);
}
