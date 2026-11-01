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
export * from "./raw-material";
export * from "./stock-operation";
export * from "./job-work";
export * from "./job-challan";
export * from "./masters";
export * from "./shades";
export * from "./products";
export * from "./validation";
export * from "./semver";
export * from "./format";
export * from "./devices";
export * from "./next-path";
export * from "./releases";

export * from "./auth";
