import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { RegisterNoun } from "@/ui/components/register-controls";

/** What each register counts, in its own words. */
export const ORDER_NOUN: RegisterNoun = { one: "order", many: "orders" };
export const ORDER_ROW_NOUN: RegisterNoun = {
  one: "order row",
  many: "order rows",
};
export const OPEN_ORDER_ROW_NOUN: RegisterNoun = {
  one: "open order row",
  many: "open order rows",
};
export const LOT_NOUN: RegisterNoun = { one: "lot", many: "lots" };
export const OUT_LOT_NOUN: RegisterNoun = {
  one: "lot with a job worker",
  many: "lots with job workers",
};
export const RETURNED_LOT_NOUN: RegisterNoun = {
  one: "returned lot",
  many: "returned lots",
};
export const REJECTED_LOT_NOUN: RegisterNoun = {
  one: "rejected lot",
  many: "rejected lots",
};
export const NO_ORDER_LOT_NOUN: RegisterNoun = {
  one: "lot without an order",
  many: "lots without an order",
};
export const JOB_WORKER_NOUN: RegisterNoun = {
  one: "job worker",
  many: "job workers",
};
export const CHALLAN_NOUN: RegisterNoun = { one: "challan", many: "challans" };
export const DRAFT_NOUN: RegisterNoun = { one: "draft", many: "drafts" };
export const USER_NOUN: RegisterNoun = { one: "user", many: "users" };
export const HISTORY_NOUN: RegisterNoun = { one: "change", many: "changes" };
export const RECIPE_NOUN: RegisterNoun = {
  one: "color recipe",
  many: "color recipes",
};
export const DELETED_NOUN: RegisterNoun = {
  one: "deleted record",
  many: "deleted records",
};
export const MASTER_NOUNS: Record<MasterKind, RegisterNoun> = {
  company: { one: "company", many: "companies" },
  party: { one: "party", many: "parties" },
  color: { one: "color", many: "colors" },
  quality: { one: "denier", many: "deniers" },
  tare_item: { one: "tare item", many: "tare items" },
};
