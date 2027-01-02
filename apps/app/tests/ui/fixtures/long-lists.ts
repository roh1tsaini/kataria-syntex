import type { Page } from "@playwright/test";
import type { createSampleInstance } from "../../fixtures/sample-api";

type Api = ReturnType<typeof createSampleInstance>["app"];
type Row = Record<string, unknown>;

const isRows = (value: unknown): value is Row[] =>
  Array.isArray(value) &&
  value.every((row) => typeof row === "object" && row !== null);

/** What names one row in each list the app reads. */
const IDS = ["id", "lotId", "jobWorkerId", "workerId"];

const LISTS =
  /^\/api\/(orders(\/rows)?|job-work\/(workers|rejects|lots)|challans|masters\/\w+\/register|color-recipes|recycle-bin|history|users)$/;
const ROWS = /^(rows|orders|workers|rejects|lots|records|items|users|entries)$/;

/** Another row's id in the same form, which the app checks. */
function copyId(id: string, index: number): string {
  return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)
    ? `${id.slice(0, -12)}${String(index).padStart(12, "0")}`
    : `${id}-${index}`;
}

/** One deleted, several edited and one added record, for the lists that start
 *  empty: the recycle bin, the logs and the users. */
async function seed(api: Api) {
  const send = (path: string, method: string, body?: object) =>
    api.request(`http://test.local${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const list = (await (await send("/api/masters/color", "GET")).json()) as {
    records: { id: string }[];
  };
  const [first, second] = list.records;
  if (!first || !second) throw new Error("The sample needs two colors.");
  await send(`/api/masters/color/${first.id}`, "PUT", {
    kind: "color",
    name: "Deep teal",
  });
  await send(`/api/masters/color/${second.id}`, "DELETE");
  await send("/api/users", "POST", {
    name: "Ravi",
    phone: "9876543210",
    email: null,
    role: "staff",
    access: {
      orders: "view",
      job_work: "hidden",
      challans: "hidden",
      color_recipes: "hidden",
      masters: "hidden",
      delete: false,
    },
  });
}

/** Answers every list with `count` rows, so each page is long enough to scroll. */
export async function lengthenLists(page: Page, api: Api, count: number) {
  await seed(api);
  await page.route(
    (url) => LISTS.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") return route.fallback();
      const response = await api.request(request.url());
      const body = (await response.json()) as Row;
      for (const [key, rows] of Object.entries(body)) {
        if (!ROWS.test(key) || !isRows(rows) || rows.length === 0) continue;
        body[key] = Array.from({ length: count }, (_, index) => {
          const row = { ...rows[index % rows.length] };
          // The sample's own rows keep their names, so they still open.
          if (index >= rows.length)
            for (const id of IDS)
              if (typeof row[id] === "string") row[id] = copyId(row[id], index);
          return row;
        });
      }
      const version = response.headers.get("X-Auth-Version");
      await route.fulfill({
        status: response.status,
        contentType: "application/json",
        headers: version ? { "X-Auth-Version": version } : {},
        body: JSON.stringify(body),
      });
    },
  );
}
