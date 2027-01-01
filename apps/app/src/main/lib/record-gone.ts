import { ApiError } from "@kataria-syntex/app-core/api";

/** The record was deleted or never was: reading it again cannot help. */
export const recordGone = (error: unknown): boolean =>
  error instanceof ApiError && error.code === "not_found";
