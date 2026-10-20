/**
 * Offline banner.
 *
 * Saving is online-only: when the server is unreachable this strip says so
 * plainly. Nothing to tap and nothing queued — the form the user was filling
 * stays open with its input intact, and saving works again as soon as the
 * connection returns.
 */
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { CloudOff } from "lucide-react";
import { useSync } from "@kataria-syntex/app-core";

import { EASE_OUT } from "@/ui/lib/motion";

const OFFLINE_MESSAGE = "You\u2019re offline \u2014 go online to save.";

export function OfflineBanner() {
  const online = useSync((s) => s.online);
  const reduceMotion = useReducedMotion();

  return (
    <>
      {/* Always mounted so the announcement is not missed when the strip
          arrives with its text already in place. */}
      <p className="sr-only" role="status" aria-live="polite">
        {online ? "" : OFFLINE_MESSAGE}
      </p>
      <AnimatePresence>
        {!online && (
          <motion.div
            key="offline-banner"
            initial={{ opacity: 0, y: reduceMotion ? 0 : -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : -8 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="flex items-center justify-center gap-2 border-b border-warning/30 bg-warning/10 py-1.5 pr-4 pl-16 text-meta leading-5 font-medium text-warning md:px-4 md:pl-4"
            aria-hidden
          >
            <CloudOff className="size-4" aria-hidden />
            <span>{OFFLINE_MESSAGE}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
