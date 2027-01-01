import { challanTotal, closeWork, expect, test } from "./fixtures/app";

test("a lot heads its boxes once, and each box prints as a box or a bag", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Delivery Challan\b/ })
    .click();
  await page.getByRole("button", { name: /^Details for JW1-1\b/ }).click();
  const detail = page.locator('[data-work-page="job-work-detail"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.locator('[data-work-page="job-work-form"]');
  await expect(form).toBeVisible();

  // One lot, two boxes: lot, denier and color stand once above them.
  await expect(form.getByLabel(/^Gross weight, lot 1, /)).toHaveCount(2);
  await expect(form.locator(".lot-line")).toHaveCount(1);
  await form.getByRole("button", { name: "Edit lot details, lot 1" }).click();
  await expect(
    form.getByLabel("Lot number, lot 1", { exact: true }),
  ).toHaveCount(1);
  for (const field of ["Denier, lot 1", "Color, lot 1"])
    await expect(
      form.getByRole("combobox", { name: field, exact: true }),
    ).toHaveCount(1);

  // Box is the default; a new row copies the one above it.
  const kind = (box: number) =>
    form.getByRole("group", {
      name: `Print as, lot 1, box ${box}`,
      exact: true,
    });
  await expect(kind(1).getByRole("button", { name: "Box" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await kind(2).getByRole("button", { name: "Bag" }).click();
  const net = await challanTotal(form, "net").textContent();
  await form.getByRole("button", { name: /^Add row/ }).click();
  await expect(kind(3).getByRole("button", { name: "Bag" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The switch changes no number.
  await expect(challanTotal(form, "boxes")).toHaveText("3");
  await expect(challanTotal(form, "net")).toHaveText(net ?? "");
  await form.getByRole("button", { name: "Remove lot 1, box 3" }).click();

  // Remarks and the summary share the foot on a PC and stack on a phone.
  const [remarks, summary] = await Promise.all([
    form.getByLabel("Remarks", { exact: true }).boundingBox(),
    form.getByRole("region", { name: "Summary", exact: true }).boundingBox(),
  ]);
  if (!remarks || !summary) throw new Error("The foot is not on the page");
  if (isMobile) expect(summary.y).toBeGreaterThan(remarks.y + remarks.height);
  else expect(summary.x).toBeGreaterThan(remarks.x + remarks.width);

  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toBeHidden();
  const { records } = (await (
    await sampleApi.request(
      "http://localhost/api/challans?company=test-company&q=JW1-1",
    )
  ).json()) as { records: Array<{ id: string; challanNo: string }> };
  const id = records.find((record) => record.challanNo === "JW1-1")?.id;
  const saved = (await (
    await sampleApi.request(
      `http://localhost/api/job-work/records/${id}?company=test-company`,
    )
  ).json()) as {
    record: { lots: Array<{ boxes: Array<{ packType: string }> }> };
  };
  expect(saved.record.lots[0]?.boxes.map((box) => box.packType)).toEqual([
    "box",
    "bag",
  ]);
  await closeWork(page).catch(() => undefined);
});
