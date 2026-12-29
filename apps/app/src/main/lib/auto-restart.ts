/** When a desktop app nobody is using may restart itself into an update. */

/** No key, click or movement anywhere in the app for this long. */
export const QUIET_RESTART_SECONDS = 10 * 60;

export function mayRestartQuietly(input: {
  ready: boolean;
  version: string | null;
  /** Seconds since the last input in any of the app's windows. */
  idleSeconds: number;
  /** A form with changes, or a save without its answer. */
  unsaved: boolean;
  dialogOpen: boolean;
  online: boolean;
  /** The version the app last restarted itself for. */
  triedVersion: string | null;
}): boolean {
  return (
    input.ready &&
    input.version !== null &&
    // One try per version: an install that fails must not restart in circles.
    input.triedVersion !== input.version &&
    input.idleSeconds >= QUIET_RESTART_SECONDS &&
    !input.unsaved &&
    !input.dialogOpen &&
    input.online
  );
}
