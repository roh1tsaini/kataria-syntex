import { ApiError } from "./api";

/** A response without saved proof can only give a definitive rejection in the 4xx range. */
export function isUncertainSaveError(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.isNetworkError ||
    error.status < 400 ||
    error.status >= 500
  );
}
