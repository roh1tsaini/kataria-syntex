import type { JobSend } from "./job-work";

/** Public origin of the document-sharing site (apps/docs). */
export const SHARED_DOCS_ORIGIN = "https://docs.katariasyntex.workers.dev";

/** Exactly the job-send fields the printed challan shows; nothing else leaves the app Worker. */
export type SharedChallan = Pick<
  JobSend,
  | "number"
  | "date"
  | "companyName"
  | "companyAddress"
  | "companyGstin"
  | "companyPan"
  | "companyMobile"
  | "companyTerms"
  | "workerName"
  | "workerAddress"
  | "workerGstin"
  | "ownerName"
  | "bags"
  | "cones"
  | "grossKg"
  | "lessKg"
  | "netKg"
  | "denier"
  | "lotNo"
  | "tubeTare"
  | "bagTare"
  | "manualLess"
  | "remarks"
  | "byName"
> & { rows: Pick<JobSend["rows"][number], "cones" | "colorName">[] };

/** Link code sits after `#` so it never reaches server logs or referrers. */
export function sharedChallanUrl(code: string): string {
  return `${SHARED_DOCS_ORIGIN}/#${code}`;
}

/** Link codes are base64url text of 32 random bytes (256 bits). */
export const SHARED_LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
