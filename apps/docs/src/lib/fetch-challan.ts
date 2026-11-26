import type { SharedChallan } from "@kataria-syntex/shared";

type ChallanResult =
  { status: "ready"; challan: SharedChallan } | { status: "unavailable" };

/**
 * The app Worker owns the document shape; the viewer only checks the fields it
 * reads, so a malformed reply fails as a network error instead of rendering
 * half a challan.
 */
function isSharedChallan(value: unknown): value is SharedChallan {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record.number !== "string" ||
    typeof record.date !== "string" ||
    !Array.isArray(record.rows)
  ) {
    return false;
  }
  if (record.kind === "challan") {
    return (
      typeof record.title === "string" &&
      typeof record.firm === "object" &&
      record.firm !== null &&
      typeof record.party === "object" &&
      record.party !== null
    );
  }
  return (
    typeof record.companyName === "string" &&
    typeof record.workerName === "string"
  );
}

/**
 * One POST per open. The code travels in the request body, never in a URL, so
 * neither the page request nor the API call carries it in a log line.
 */
export async function fetchChallan(code: string): Promise<ChallanResult> {
  const response = await fetch("/api/challan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });

  if (response.status === 404) return { status: "unavailable" };
  if (!response.ok)
    throw new Error(`Challan request failed with status ${response.status}`);

  const body: unknown = await response.json().catch(() => null);
  const challan =
    typeof body === "object" && body !== null && "challan" in body
      ? body.challan
      : null;
  if (!isSharedChallan(challan))
    throw new Error("Challan response was not readable");

  return { status: "ready", challan };
}
