import type { Page } from "@playwright/test";
import { expect, menuChoice, test } from "./fixtures/app";

const JSON_HEADERS = { "Content-Type": "application/json" };

const openEdit = async (page: Page, name: string) => {
  await page
    .getByRole("button", { name: new RegExp(`^More actions for ${name}`) })
    .first()
    .click();
  await menuChoice(page, /^Edit/).click();
};

/** Two people have one record open. Each saves what they changed, and neither
 *  puts back what the other one replaced. */
test("a party keeps what someone else saved while its form was open", async ({
  page,
  sampleApi,
}) => {
  const { records } = await (
    await sampleApi.request("/api/masters/party")
  ).json();
  const { id } = records.find(
    (record: { name: string }) => record.name === "Shah Textiles",
  );
  const path = `/api/masters/party/${id}`;
  const read = async () =>
    (await (await sampleApi.request(path)).json()).record;
  await page.goto("/masters?list=party");
  await openEdit(page, "Shah Textiles");
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Shah Textile Mills");
  await form.getByRole("button", { name: "Add address" }).click();
  const mine = form.getByRole("textbox", { name: /^Address \d/ }).last();
  await mine.fill("Typed here");

  const before = await read();
  const other = await sampleApi.request(path, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      ...before,
      mobile: "+919812345678",
      locations: [
        ...before.locations,
        { id: "other-address", address: "Typed by someone else" },
      ],
    }),
  });
  expect(other.status).toBe(200);

  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toHaveCount(0);
  const saved = await read();
  expect(saved.name).toBe("Shah Textile Mills");
  expect(saved.mobile).toBe("+919812345678");
  expect(
    saved.locations.map(({ address }: { address: string }) => address),
  ).toEqual([
    ...before.locations.map(({ address }: { address: string }) => address),
    "Typed by someone else",
    "Typed here",
  ]);
});

test("a color recipe keeps the note someone else saved", async ({
  page,
  sampleApi,
}) => {
  const list = async () =>
    (await (await sampleApi.request("/api/color-recipes")).json()).items;
  const [recipe] = await list();
  await page.goto("/color-recipes");
  await openEdit(page, `${recipe.denier} · ${recipe.colorName}`);
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await form.getByRole("button", { name: "Remove", exact: true }).click();
  const other = await sampleApi.request(`/api/color-recipes/${recipe.id}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      qualityId: recipe.qualityId,
      colorId: recipe.colorId,
      swatchHex: recipe.swatchHex,
      note: "Typed by someone else",
    }),
  });
  expect(other.status).toBe(200);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toHaveCount(0);
  const saved = (await list()).find(
    ({ id }: { id: string }) => id === recipe.id,
  );
  expect(saved.swatchHex).toBeNull();
  expect(saved.note).toBe("Typed by someone else");
});

test("a user's access is not put back by someone who only renames them", async ({
  page,
  sampleApi,
}) => {
  const input = {
    name: "Ravi Kumar",
    phone: "+919876543210",
    email: null,
    role: "staff",
    access: {
      orders: "edit",
      job_work: "edit",
      challans: "edit",
      color_recipes: "hidden",
      masters: "edit",
      delete: true,
    },
  };
  const write = (path: string, method: string, body: unknown) =>
    sampleApi.request(path, {
      method,
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  const added = await write("/api/users", "POST", input);
  const { user } = await added.json();
  await page.goto("/users");
  await openEdit(page, "Ravi Kumar");
  const form = page.locator('[data-work-page="user-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Ravi K");
  await form
    .getByRole("group", { name: "Color recipes", exact: true })
    .getByRole("button", { name: "View", exact: true })
    .click();
  const other = await write(`/api/users/${user.id}`, "PUT", {
    ...input,
    access: { ...input.access, masters: "hidden", delete: false },
  });
  expect(other.status).toBe(200);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toHaveCount(0);
  const { users } = await (await sampleApi.request("/api/users")).json();
  const saved = users.find(({ id }: { id: string }) => id === user.id);
  expect(saved.name).toBe("Ravi K");
  expect(saved.access).toEqual({
    ...input.access,
    color_recipes: "view",
    masters: "hidden",
    delete: false,
  });
});

test("a refused save gives the keyboard back its place", async ({ page }) => {
  await page.goto("/masters?list=quality");
  await openEdit(page, "150/48");
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("151/48");
  await page.route("**/api/masters/quality/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 503, json: { error: "unavailable" } })
      : route.fallback(),
  );
  await name.press("Enter");
  await expect(page.locator(".toast-slot").first()).toBeVisible();
  await expect(name).toBeFocused();
});
