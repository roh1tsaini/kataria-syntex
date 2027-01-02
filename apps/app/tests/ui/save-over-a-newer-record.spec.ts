import { expect, pickRowAction, registerRows, test } from "./fixtures/app";

const FIRM = "company=test-company";

/** The list on screen is older than the server: someone else saved since. */
test("an edit from an old list never writes over a newer challan", async ({
  page,
  sampleApi,
}) => {
  const read = async <T>(path: string) =>
    (await (await sampleApi.request(path)).json()) as T;
  type Saved = { id: string; revision: number; remarks: string };
  const { records } = await read<{ records: Saved[] }>(
    `/api/challans?${FIRM}&typeId=delivery`,
  );
  const id = records[0]?.id ?? "";
  const path = `/api/challans/${id}`;
  const now = async () =>
    (
      await read<{ record: Saved & { finishOrderIds?: string[] } }>(
        `${path}?${FIRM}`,
      )
    ).record;

  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Delivery Challan/ })
    .click();
  const row = registerRows(page).first();
  await expect(row).toBeVisible();

  const { finishOrderIds = [], revision, ...fields } = await now();
  const answer = await sampleApi.request(path, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      revision,
      reason: "",
      finishOrderIds,
      fields: { ...fields, companyId: "test-company", remarks: "Gate 2" },
    }),
  });
  expect(answer.ok).toBe(true);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() === "GET") await held;
      await route.fallback();
    },
  );
  await pickRowAction(row, /^Edit/);
  const form = page.locator('[data-work-page="challan-form"]');
  await form.getByLabel("Remarks", { exact: true }).fill("Mine");
  await form.getByLabel("Reason for changes").fill("Late");
  const fresh = page.waitForResponse((response) =>
    response.url().includes(path),
  );
  release();
  await fresh;
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("This entry changed.").first()).toBeVisible();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("Mine");
  expect((await now()).remarks).toBe("Gate 2");
});
