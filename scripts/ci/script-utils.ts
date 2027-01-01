/** Shared by the scripts the pipeline runs. */

/** Prints a failure and exits non-zero. `never` keeps TypeScript's narrowing. */
export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One Cloudflare account API call: a GET, or a POST when a body is given. */
export async function cloudflare<T>(path: string, body?: object): Promise<T> {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
    process.env;
  if (!account || !token)
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are needed.",
    );
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    },
  );
  const text = await res.text();
  if (!res.ok)
    throw new Error(`Cloudflare ${path} failed: ${res.status} ${text}`);
  const answer = JSON.parse(text) as { success?: boolean; result?: T };
  if (!answer.success || !answer.result)
    throw new Error(`Cloudflare ${path} refused: ${text}`);
  return answer.result;
}
