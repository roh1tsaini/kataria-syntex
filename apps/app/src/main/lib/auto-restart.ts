/** When a desktop app nobody is using may restart itself into an update. */

/** The app is on screen: no key, click or movement in it for this long. */
export const QUIET_RESTART_SECONDS = 10 * 60;

/** Nobody can see it (tray, minimized, locked), so a minute is enough. */
export const AWAY_RESTART_SECONDS = 60;

export function mayRestartQuietly(input: {
  ready: boolean;
  version: string | null;
  /** Seconds since the last input in any of the app's windows. */
  idleSeconds: number;
  /** In the tray, minimized, or behind the lock screen. */
  away: boolean;
  /** Printing, holding files for WhatsApp, or rows ticked for a job. */
  busy: boolean;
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
    input.idleSeconds >=
      (input.away ? AWAY_RESTART_SECONDS : QUIET_RESTART_SECONDS) &&
    !input.busy &&
    !input.unsaved &&
    !input.dialogOpen &&
    input.online
  );
}
