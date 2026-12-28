import { test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";

const phoneLayout = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** Two edits and a delete on shared masters, so History has all three. */
async function changeColors(
  sampleApi: Parameters<Parameters<typeof test>[2]>[0]["sampleApi"],
) {
  const list = (await (
    await sampleApi.request("http://test.local/api/masters/color")
  ).json()) as { records: { id: string; name: string }[] };
  const [first, second] = list.records;
  if (!first || !second) throw new Error("The sample needs two colors.");
  const send = (path: string, method: string, body?: object) =>
    sampleApi.request(`http://test.local${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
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
      tracker: "hidden",
      color_recipes: "hidden",
      masters: "hidden",
      delete: false,
    },
  });
  return { first, second };
}

async function pickFilter(page: Page, field: string, option: string) {
  if (phoneLayout(page)) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.getByRole("dialog", { name: /^Filters/ });
    await sheet.getByRole("combobox", { name: field, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    return;
  }
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${field}`) }).click();
  await page.getByRole("menuitemradio", { name: option, exact: true }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
}

test("shows changes by day with only the changed fields, and filters them", async ({
  page,
  sampleApi,
}) => {
  const { first, second } = await changeColors(sampleApi);
  await page.goto("/history");
  const list = page.getByRole("list", { name: "Changes" });
  await expect(
    list.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const edited = list.getByRole("article", { name: "Color Deep teal" });
  await expect(edited).toContainText("Edited");
  await expect(edited).toContainText("Test user");
  await expect(edited).toContainText(`Name: ${first.name} → Deep teal`);
  await expect(
    list.getByRole("article", { name: `Color ${second.name}` }),
  ).toContainText("Deleted");
  await expect(list.getByRole("article", { name: "User Ravi" })).toContainText(
    "Phone: Blank → +919876543210",
  );
  await expect(page.getByRole("button", { name: /restore/i })).toHaveCount(0);

  await pickFilter(page, "Action", "Deleted");
  await expect(list.getByRole("article")).toHaveCount(1);
  await pickFilter(page, "Action", "All actions");
  await pickFilter(page, "Area", "Users");
  await expect(list.getByRole("article")).toHaveCount(1);
  await expect(list.getByRole("article", { name: "User Ravi" })).toBeVisible();
});

test("searches what changed and says when nothing has", async ({
  page,
  sampleApi,
}) => {
  await page.goto("/history");
  await expect(page.getByText("No changes yet")).toBeVisible();
  if (phoneLayout(page)) return;
  await changeColors(sampleApi);
  await page.goto("/orders");
  await page.goto("/history");
  await page.getByRole("searchbox", { name: "Search history" }).fill("teal");
  const list = page.getByRole("list", { name: "Changes" });
  await expect(list.getByRole("article")).toHaveCount(1);
  await page
    .getByRole("searchbox", { name: "Search history" })
    .fill("nothing like this");
  await expect(page.getByText("No matching records")).toBeVisible();
});
