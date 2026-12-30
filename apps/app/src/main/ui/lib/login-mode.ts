/**
 * Remembers which sign-in method (Phone number or Email) was used last on
 * this device. Guarded so windowless tests and blocked storage fall back to
 * Phone number.
 */
export type LoginMode = "phone" | "email";

const LOGIN_MODE_KEY = "threads-login-mode.v1";

export function readLoginMode(): LoginMode {
  try {
    if (typeof localStorage === "undefined") return "phone";
    return localStorage.getItem(LOGIN_MODE_KEY) === "email" ? "email" : "phone";
  } catch {
    return "phone";
  }
}

export function writeLoginMode(mode: LoginMode): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LOGIN_MODE_KEY, mode);
  } catch {
    // Blocked storage keeps the choice in memory for this visit.
  }
}
