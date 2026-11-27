interface CompanyInfo {
  name: string;
  tagline: string;
  established: number;
  location: string;
  phone: string;
  email: string;
}

export const COMPANY_DETAILS: CompanyInfo = {
  name: "Kataria Syntex",
  tagline: "Yarn, sourced straight from Surat.",
  established: 2004,
  location: "Surat, Gujarat, India",
  phone: "+91 93758 30760",
  email: "katariasyntex@gmail.com",
};

export { cn } from "./cn";
export * from "./errors";
export * from "./business";
export * from "./packing-challan-core";
export * from "./packing-challan";
export * from "./color-recipe-save";
export * from "./recipe-dose";
export * from "./raw-material";
export * from "./recycle-bin";
export * from "./raw-stock";
export * from "./raw-stock-operation";
export * from "./register-page";
export * from "./pvc-tubes";
export {
  isCanonicalUtcTimestamp,
  isStockOperationReference,
  type StockOperationReference,
} from "./stock-operation-core";
export { stockOperationReferenceSchema } from "./stock-operation";
export * from "./job-work";
export * from "./colour-program";
export * from "./worker-quality-ledger";
export * from "./worker-reconciliation";
export * from "./job-reconciliation-html";
export * from "./job-challan";
export * from "./print-format";
export * from "./delivery-challan-html";
export * from "./challan-view";
export * from "./shared-documents";
export * from "./masters";
export * from "./master-normalize";
export * from "./shades";
export * from "./products";
export * from "./validation";
export * from "./semver";
export * from "./format";
export * from "./devices";
export * from "./next-path";
export * from "./releases";

export * from "./auth";
export * from "./staff-login";
export {
  WORK_ROLE_PERMISSION_CATALOG,
  workRoleNameKey,
  canWork,
} from "./work-role-core";
export type { WorkPermission } from "./work-role-core";
export * from "./work-role";
export * from "./security-admin-core";
export * from "./security-admin";
export * from "./worker-balance";
export * from "./worker-return";
export * from "./worker-arrival";
export * from "./worker-send-balance";
export * from "./worker-missing";
export * from "./worker-responsibility";

export * from "./orders-core";
export * from "./orders";

export * from "./auth-core";
export * from "./job-work-core";
export * from "./raw-material-core";
export * from "./raw-stock-operation-core";
export * from "./worker-arrival-core";
export * from "./worker-responsibility-core";
export * from "./worker-send-balance-core";
export * from "./overview";
export * from "./search";
export type { DyeForm, DyeSuggestion } from "./dye-catalog";
