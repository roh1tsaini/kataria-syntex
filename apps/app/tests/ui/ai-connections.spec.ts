import { expect, test } from "./fixtures/app";

const REQUEST = new URLSearchParams({
  response_type: "code",
  client_id: "test-client",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "a".repeat(43),
  code_challenge_method: "S256",
  state: "s1",
});

test("AI connections start off, hand out one code, and shut an app out", async ({
  page,
}) => {
  await page.goto("/settings?section=ai");
  const allow = page.getByRole("switch", { name: "Allow AI connections" });
  await expect(allow).toBeEnabled();
  await expect(allow).toHaveAttribute("aria-checked", "false");
  const add = page.getByRole("button", { name: "New connection" });
  await expect(add).toHaveCount(0);
  await allow.click();
  await expect(allow).toHaveAttribute("aria-checked", "true");

  await add.click();
  const form = page.getByRole("dialog", { name: "New AI connection" });
  await form.getByRole("button", { name: "Make code" }).click();
  await expect(form.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Name").fill("Ravi's Claude");
  await form.getByRole("button", { name: "Make code" }).click();
  const issued = page.getByRole("dialog", { name: "Connect Ravi's Claude" });
  await expect(issued).toContainText("/mcp");
  await expect(issued).toContainText(/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/);
  await issued.getByRole("button", { name: "Done" }).click();

  const row = page.locator("[data-ai-connection]");
  await expect(row).toContainText("Waiting for its code to be used");
  const own = row.getByRole("switch", { name: "Allow Ravi's Claude" });
  await own.click();
  await expect(own).toHaveAttribute("aria-checked", "false");
  await expect(row).toContainText("Off");

  await row.getByRole("button", { name: "Actions for Ravi's Claude" }).click();
  await page
    .getByRole("menuitem", { name: "Remove" })
    .or(page.getByRole("button", { name: "Remove", exact: true }))
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(row).toHaveCount(0);
});

test("an AI app is let in with the code, and says where it goes", async ({
  page,
  sampleApi,
}) => {
  await sampleApi.request("/api/ai", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on: true }),
  });
  const { code } = (await (
    await sampleApi.request("/api/ai/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Rohit's Claude" }),
    })
  ).json()) as { code: string };
  await page.route("https://claude.ai/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Back in Claude</h1>",
    }),
  );
  await page.goto(`/connect-ai?${REQUEST}`);
  const main = page.getByRole("main");
  await expect(main).toContainText("claude.ai");
  const connect = main.getByRole("button", { name: "Connect", exact: true });
  await expect(connect).toBeDisabled();
  const field = main.getByLabel("Code");
  await field.fill("zzzzzzzzzzzz");
  await expect(field).toHaveValue("ZZZZ-ZZZZ-ZZZZ");
  await connect.click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill(code.toLowerCase());
  await connect.click();
  await expect(page).toHaveURL(
    /^https:\/\/claude\.ai\/api\/mcp\/auth_callback/,
  );
});

test("a record names who added and changed it", async ({ page }) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Kiran Textiles");
  await form.getByRole("button", { name: "Add party" }).click();
  await expect(form).toBeHidden();
  await page
    .getByRole("button", { name: "Kiran Textiles", exact: true })
    .first()
    .click();
  const view = page.locator('[data-work-page="master-details"]');
  await expect(view).toContainText("Added by");
  await expect(view).not.toContainText("Last changed by");
});
