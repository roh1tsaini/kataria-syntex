/**
 * One notification that follows a job on another PC: sent, printing, printed,
 * or why not. Loaded with the sheet that sends it.
 */
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  isPrintJobOver,
  type PrintFailure,
  type PrintJobRequest,
  type PrintJobView,
} from "@kataria-syntex/shared/printing-core";
import { toast } from "@/ui/components/toast";
import { cancelPrintJob, printJobAfter, sendPrintJob } from "./print-stations";

/** The server has given every job an end well before this. */
const FOLLOW_MS = 10 * 60_000;
const RETRY_MS = 3_000;

const WHY: Record<PrintFailure, string> = {
  signed_out: "Nobody is signed in to the app on that PC.",
  no_access: "The person signed in there may not see this record.",
  not_found: "This record has no such paper any more.",
  pages: "Those pages are not in the document. Check the page numbers.",
  printer_missing: "That printer changed or was removed. Choose again.",
  printer_failed: "The printer did not take it. Check it on that PC.",
  too_late: "The PC was asleep or busy for too long. Print again.",
  failed: "That PC could not make the document. Print again.",
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lostAnswer = (error: unknown) =>
  error instanceof ApiError && error.isNetworkError;
/** The server may still have taken what it did not answer. */
const noAnswer = (error: unknown) =>
  lostAnswer(error) || (error instanceof ApiError && error.status >= 500);

/** Says where the job stands, always in the same notification. */
function show(job: PrintJobView, station: string, cancel: () => void): void {
  const { id } = job;
  switch (job.state) {
    case "sent":
      toast.loading(`Sent to ${station}`, {
        id,
        action: { label: "Cancel", onClick: cancel, keepOpen: true },
      });
      return;
    case "printing":
      toast.loading(`Printing on ${station}`, { id });
      return;
    case "done":
      toast.success(`Printed on ${station}`, { id });
      return;
    case "cancelled":
      toast.info("Print cancelled", { id });
      return;
    case "expired":
      toast.error(`${station} did not answer`, {
        id,
        description: "Nothing was printed.",
      });
      return;
    case "unknown":
      toast.warning(`${station} lost its connection`, {
        id,
        description: "It may have printed. Check there before you print again.",
      });
      return;
    case "failed":
      toast.error(`Could not print on ${station}`, {
        id,
        description: WHY[job.reason ?? "failed"],
      });
  }
}

/** Sends once more when the first answer was lost: the id makes it one job. */
async function send(request: PrintJobRequest): Promise<PrintJobView> {
  try {
    return (await sendPrintJob(request)).job;
  } catch (error) {
    if (!noAnswer(error)) throw error;
    await pause(RETRY_MS);
    return (await sendPrintJob(request)).job;
  }
}

export async function printOnStation(
  request: PrintJobRequest,
  station: string,
): Promise<void> {
  const { id } = request;
  const person = useAuth.getState().user?.id;
  const samePerson = () => useAuth.getState().user?.id === person;
  toast.loading(`Sending to ${station}`, { id });
  let job: PrintJobView;
  try {
    job = await send(request);
  } catch (error) {
    if (!samePerson()) return;
    if (lostAnswer(error))
      toast.warning(`Could not reach ${station}`, {
        id,
        description:
          "Check your connection, and the printer before you print again.",
      });
    else
      toast.error(`Could not print on ${station}`, {
        id,
        description: friendlyError(error),
      });
    return;
  }
  const cancel = () => {
    cancelPrintJob(id).then(
      // Taken in the meantime: the follower below says so.
      ({ job: now }) => {
        if (now.state === "cancelled" && samePerson())
          show(now, station, cancel);
      },
      (error: unknown) =>
        toast.error("Could not cancel the print", {
          description: friendlyError(error),
        }),
    );
  };
  show(job, station, cancel);
  const until = Date.now() + FOLLOW_MS;
  while (!isPrintJobOver(job.state) && Date.now() < until) {
    let next: PrintJobView;
    try {
      next = (await printJobAfter(id, job.state)).job;
    } catch (error) {
      if (!samePerson()) return;
      if (noAnswer(error)) {
        await pause(RETRY_MS);
        continue;
      }
      break;
    }
    if (!samePerson()) return;
    if (next.state !== job.state) show(next, station, cancel);
    job = next;
  }
  if (!isPrintJobOver(job.state))
    show({ id, state: "unknown", reason: null }, station, cancel);
}
