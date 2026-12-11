/**
 * Failure reporting shared by the scripts the pipeline runs, so a CLI script
 * and a release script print and exit the same way.
 */

/**
 * Prints a failure on stderr and exits non-zero. The return type is `never`, so
 * a caller can `fail(...)` and keep TypeScript's control-flow narrowing.
 */
export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Message from an unknown thrown value for failure reporting. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
