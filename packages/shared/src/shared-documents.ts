import type { DeliveryChallanView } from "./delivery-challan-html";
import type { JobSend } from "./job-work";

/** Public origin of the document-sharing site (apps/docs). */
export const SHARED_DOCS_ORIGIN = "https://docs.katariasyntex.workers.dev";

/** Exactly the job-send fields the printed challan shows; nothing else leaves the app Worker. */
export type SharedJobChallan = Pick<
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
  | "allowanceKg"
  | "denier"
  | "lotNo"
  | "tubeTare"
  | "bagTare"
  | "manualLess"
  | "remarks"
  | "byName"
> & {
  kind?: "job_send";
  rows: Pick<
    JobSend["rows"][number],
    "cones" | "colorName" | "plannedKg" | "deliveryPartyName"
  >[];
};

/** Exactly the operation challan fields the printed challan shows; nothing else leaves the app Worker. */
export type SharedDeliveryChallan = Omit<
  DeliveryChallanView,
  "copies" | "qrSvg"
> & {
  kind: "challan";
};

export type SharedChallan = SharedJobChallan | SharedDeliveryChallan;

export function isSharedDeliveryChallan(
  challan: SharedChallan,
): challan is SharedDeliveryChallan {
  return "kind" in challan && challan.kind === "challan";
}

/** Link code sits after `#` so it never reaches server logs or referrers. */
export function sharedChallanUrl(code: string): string {
  return `${SHARED_DOCS_ORIGIN}/#${code}`;
}

/** Link codes are base64url text of 32 random bytes (256 bits). */
export const SHARED_LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
