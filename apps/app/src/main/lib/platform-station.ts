import { desktopBridge } from "./platform";

/** Makes the PDFs other devices print on this PC. Nothing outside the desktop
 *  app, and no drawing code before the first job. */
export function listenForStationJobs(): void {
  const bridge = desktopBridge();
  bridge?.onStationJob((job) => {
    void import("./station-print")
      .then(({ makeStationPdf }) => makeStationPdf(job))
      .catch(() => ({ failure: "failed" as const }))
      .then((answer) => bridge.stationJobMade(job.id, answer))
      .catch(() => undefined);
  });
}
