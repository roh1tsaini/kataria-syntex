/**
 * Business data shapes shared by the server routes and the app shells:
 * one definition each, so a payload change fails typecheck on every side.
 * UI-only shapes stay in `apps/app`.
 */

interface FirmDetails {
  name: string;
  tagline: string;
  established: number;
  location: string;
  phone: string;
  email: string;
}

/** The firm's own identity, kept here rather than in the barrel so shells and
 * the website can read it without pulling schemas into their bundle. */
export const COMPANY_DETAILS: FirmDetails = {
  name: "Kataria Syntex",
  tagline: "Yarn, sourced straight from Surat.",
  established: 2004,
  location: "Surat, Gujarat, India",
  phone: "+91 93758 30760",
  email: "katariasyntex@gmail.com",
};

/**
 * The app's own brand, distinct from the firm above: the app name and the
 * lowercase Comfortaa wordmark the shells paint (`threads.` open, `t.` on the
 * collapsed rail). A plain constant with no schema, so the shared package stays
 * side-effect free and every shell reads one spelling.
 */
export const APP_BRAND = {
  name: "threads.",
  wordmark: "threads.",
  compactMark: "t.",
} as const;

export type Company = {
  id: string;
  name: string;
};

export type Party = {
  id: string;
  name: string;
};

export type Quality = {
  id: string;
  name: string;
};

export type HistoryKind = "create" | "edit" | "delete" | "restore";

export type RecycleItem = {
  entity:
    | "order"
    | "packing"
    | "challan"
    | "job_work_send"
    | "job_work_receive"
    | "color_recipe"
    | "company"
    | "party"
    | "quality"
    | "color"
    | "tare_item";
  id: string;
  title: string;
  description: string;
  /** Null for records that are not tied to one company, such as shared masters. */
  companyName: string | null;
  deletedAt: string;
  /** Null when retained evidence protects the item from scheduled purge. */
  purgeAt: string | null;
  /** Yarn swatch color for color recipes, null when none is saved. */
  swatchHex?: string | null;
};
