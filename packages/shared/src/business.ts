/**
 * Business data shapes shared by the server routes and the app shells —
 * one definition each, so a payload change fails typecheck on every side.
 * UI-only shapes stay in `apps/app`.
 */

export type OwnerType = "company" | "party";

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

export type RawEntryKind = "receipt" | "opening_stock";

export type Company = {
  id: string;
  name: string;
};

export type Party = {
  id: string;
  name: string;
  tags: string[];
};

export type Quality = {
  id: string;
  name: string;
  /** Other spellings pickers also match ("2-40", Hindi names). */
  aliases?: string[];
};

/** One raw material register row — the entry plus its stock batch mirrored. */
export type RawEntry = {
  id: string;
  entryKind: RawEntryKind;
  /** YYYY-MM-DD, as entered. */
  date: string;
  supplierId: string | null;
  supplierName: string | null;
  ownerId: string;
  ownerType: OwnerType;
  ownerName: string;
  lotNo: string | null;
  /** Stored stock weight in kg; null means the receipt is unweighed. */
  netKg: number | null;
  grossKg: number | null;
  tareKg: number | null;
  bags: number | null;
  eachBagKg: number | null;
  cones: number | null;
  boxes: number | null;
  notes: string | null;
  denier: string | null;
  doNo: string | null;
  challanNo: string | null;
  invoiceNo: string | null;
  creditNoteWithStock: boolean;
  createdAt: string;
};

/** The full snapshot every history version of a raw entry stores. */
export type RawSnapshot = {
  entryKind: RawEntryKind;
  date: string;
  supplierId: string | null;
  ownerId: string;
  lotNo: string | null;
  netKg: number | null;
  grossKg: number | null;
  tareKg: number | null;
  bags: number | null;
  eachBagKg: number | null;
  cones: number | null;
  boxes: number | null;
  notes: string | null;
  denier: string | null;
  doNo: string | null;
  challanNo: string | null;
  invoiceNo: string | null;
  creditNoteWithStock: boolean;
};

export type HistoryKind = "create" | "edit" | "delete" | "restore";

export type HistoryVersion = {
  version: number;
  kind: HistoryKind;
  byName: string;
  at: string;
  data: RawSnapshot;
  /** Undefined is a legacy gap; null explicitly means no prior record. */
  before?: RawSnapshot | null;
};

/** History response — versions plus the id→name maps a diff renders with. */
export type HistoryPayload = {
  versions: HistoryVersion[];
  companyNames: Record<string, string>;
  partyNames: Record<string, string>;
};

export type RecycleItem = {
  entity: "raw_entry" | "order" | "packing" | "challan" | "color_recipe";
  id: string;
  title: string;
  description: string;
  /** Null for records that are not tied to one company, such as shared masters. */
  companyName: string | null;
  deletedAt: string;
  /** Null when retained stock evidence protects the source from scheduled purge. */
  purgeAt: string | null;
};
