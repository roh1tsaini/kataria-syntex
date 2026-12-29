/**
 * When the desktop app looks for a new version by itself.
 *
 * This runs in the main process because the app spends its day in the tray,
 * where a hidden page's timers are slowed and restart each time it is shown.
 * It asks shortly after the network or the computer comes back, soon again
 * after a failure, and every quarter hour otherwise.
 */
export const CHECK_EVERY_MS = 15 * 60_000;
export const RETRY_MS = 2 * 60_000;
/** Offline costs only a local question, so it is asked often. */
export const OFFLINE_RETRY_MS = 60_000;

export type ScheduleHost = {
  online: () => boolean;
  /** A download is already running, so there is nothing to ask. */
  downloading: () => boolean;
  /** False when the release feed did not answer. */
  check: () => Promise<boolean>;
  setTimer: (run: () => void, delay: number) => unknown;
  clearTimer: (timer: unknown) => void;
};

export function createUpdateSchedule(host: ScheduleHost) {
  let timer: unknown = null;
  let running = false;

  function plan(delay: number): void {
    if (timer !== null) host.clearTimer(timer);
    timer = host.setTimer(() => {
      timer = null;
      void run();
    }, delay);
  }

  async function run(): Promise<void> {
    if (running) return;
    if (!host.online()) return plan(OFFLINE_RETRY_MS);
    if (host.downloading()) return plan(RETRY_MS);
    running = true;
    let answered = false;
    try {
      answered = await host.check();
    } catch {
      // The next try is already the short one below.
    } finally {
      running = false;
    }
    plan(answered ? CHECK_EVERY_MS : RETRY_MS);
  }

  return {
    /** The page makes the launch check, so the first one here waits a round. */
    start: () => plan(CHECK_EVERY_MS),
    /** Something changed, such as the computer waking or a download failing. */
    soon: (delay = 10_000) => plan(delay),
  };
}
