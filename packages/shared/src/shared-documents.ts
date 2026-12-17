import type { DeliveryChallanView } from "./delivery-challan-html";

/** Public origin of the document-sharing site (apps/docs). */
export const SHARED_DOCS_ORIGIN = "https://docs.katariasyntex.workers.dev";

/** Exactly the operation challan fields the printed challan shows; nothing else leaves the app Worker. */
export type SharedDeliveryChallan = Omit<
  DeliveryChallanView,
  "copies" | "qrSvg"
> & {
  kind: "challan";
};

export type SharedChallan = SharedDeliveryChallan;

export function isSharedDeliveryChallan(
  challan: SharedChallan,
): challan is SharedDeliveryChallan {
  return challan.kind === "challan";
}

/** Link code sits after `#` so it never reaches server logs or referrers. */
export function sharedChallanUrl(code: string): string {
  return `${SHARED_DOCS_ORIGIN}/#${code}`;
}

/** Link codes are base64url text of 32 random bytes (256 bits). */
export const SHARED_LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
