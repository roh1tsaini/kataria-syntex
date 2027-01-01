import type { Page } from "@playwright/test";
import { expect, phoneLayout, test } from "./fixtures/app";

/**
 * A slash in a heading only separates a place from what is open in it, so there
 * is never more than one, and a record's name leads its details instead
 * (design.md, Words and headings).
 */
type Screen = {
  path: string;
  /** What stands before the slash. Left out where there is no slash. */
  place?: string;
  title: string;
  /** The record's name, first in its details. */
  name?: string;
  /** The work tab, where it is not the title. */
  tab?: string;
  /** Opened by this tab of the challan page. */
  details?: true;
};

const CUSTOM = "a2000000-0000-4000-8000-000000000003";

async function screens(
  read: (path: string) => Promise<Record<string, never[]>>,
): Promise<Screen[]> {
  const company = "company=test-company";
  const first = async <Row>(path: string, key: string) =>
    ((await read(path))[key] as Row[])[0];
  const order = await first<{ id: string; orderNo: string; partyName: string }>(
    `/api/orders?${company}`,
    "orders",
  );
  const challans = (await read(`/api/challans?${company}`))
    .records as unknown as {
    kind: string;
    id: string;
    challanNo: string;
    partyName: string;
    jobWorkerName: string;
  }[];
  const delivery = challans.find((row) => row.kind === "challan");
  const jobWork = challans.find((row) => row.kind === "job_work");
  const lots = (await read(`/api/job-work/lots?${company}&state=all`))
    .lots as unknown as {
    recordId: string;
    lotNo: string;
    makeChallan: boolean;
    jobWorkerName: string;
  }[];
  const plain = lots.find((lot) => !lot.makeChallan);
  const recipe = await first<{ id: string; denier: string; colorName: string }>(
    "/api/color-recipes",
    "items",
  );
  const user = await first<{ id: string; name: string }>("/api/users", "users");
  if (!delivery || !jobWork || !plain) throw new Error("The sample is empty.");

  const list: Screen[] = [
    { path: "/", title: "Home" },
    { path: "/orders", title: "Orders" },
    { path: "/challans", title: "Challans" },
    { path: "/job-work", title: "Job work" },
    { path: "/masters", title: "Masters" },
    { path: "/color-recipes", title: "Color recipes" },
    { path: "/users", title: "Users" },
    { path: "/logs", title: "Logs" },
    { path: "/recycle-bin", title: "Recycle bin" },
    {
      path: `/orders?task=detail:${order.id}`,
      place: "Orders",
      title: order.orderNo,
      name: order.partyName,
    },
    {
      path: `/orders?task=edit:${order.id}`,
      place: "Orders",
      title: `Edit ${order.orderNo}`,
      tab: order.orderNo,
    },
    {
      path: "/orders?task=settings",
      place: "Orders",
      title: "Settings",
      tab: "Order settings",
    },
    {
      path: `/challans?task=view:${delivery.id}`,
      place: "Challans",
      title: delivery.challanNo,
      name: delivery.partyName,
      details: true,
    },
    {
      path: `/challans?task=edit:${delivery.id}`,
      place: "Challans",
      title: `Edit ${delivery.challanNo}`,
      tab: delivery.challanNo,
    },
    {
      path: `/challans?task=edit:${CUSTOM}`,
      place: "Challans",
      title: "Edit CH1-1",
      tab: "CH1-1",
    },
    {
      path: `/challans?task=job:${jobWork.id}`,
      place: "Challans",
      title: jobWork.challanNo,
      name: jobWork.jobWorkerName,
      details: true,
    },
    {
      path: `/challans?task=job-edit:${jobWork.id}`,
      place: "Challans",
      title: `Edit ${jobWork.challanNo}`,
      tab: jobWork.challanNo,
    },
    {
      path: "/challans?task=types",
      place: "Challans",
      title: "Settings",
      tab: "Challan settings",
    },
    {
      path: "/challans?task=types,type-new",
      place: "Challans",
      title: "Add custom challan",
    },
    {
      path: "/challans?task=types,type:delivery",
      place: "Challans",
      title: "Settings",
      name: "Delivery Challan",
      tab: "Delivery Challan",
    },
    {
      path: "/challans?task=types,type-edit:delivery",
      place: "Challans",
      title: "Edit Delivery Challan",
      tab: "Delivery Challan",
    },
    {
      path: `/job-work?task=view:${jobWork.id}`,
      place: "Job work",
      title: jobWork.challanNo,
      name: jobWork.jobWorkerName,
    },
    {
      path: `/job-work?task=view:${plain.recordId}`,
      place: "Job work",
      title: `Lot ${plain.lotNo}`,
      name: plain.jobWorkerName,
    },
    {
      path: `/job-work?task=edit:${plain.recordId}`,
      place: "Job work",
      title: `Edit Lot ${plain.lotNo}`,
      tab: `Lot ${plain.lotNo}`,
    },
    {
      path: `/color-recipes?task=view:${recipe.id}`,
      title: "Color recipes",
      name: `${recipe.denier} · ${recipe.colorName}`,
      tab: `${recipe.denier} · ${recipe.colorName}`,
    },
    {
      path: `/color-recipes?task=edit:${recipe.id}`,
      place: "Color recipes",
      title: "Edit recipe",
      tab: `${recipe.denier} · ${recipe.colorName}`,
    },
    {
      path: "/color-recipes?task=new",
      place: "Color recipes",
      title: "Add recipe",
    },
    {
      path: `/users?task=view:${user.id}`,
      title: "Users",
      name: user.name,
      tab: user.name,
    },
    {
      path: `/users?task=edit:${user.id}`,
      place: "Users",
      title: "Edit user",
      tab: user.name,
    },
    { path: "/users?task=new", place: "Users", title: "Add user" },
    {
      path: "/settings?section=appearance",
      place: "Settings",
      title: "Appearance",
    },
  ];
  for (const [kind, label, singular] of [
    ["company", "Companies", "company"],
    ["party", "Parties", "party"],
    ["color", "Colors", "color"],
    ["quality", "Deniers", "denier"],
    ["tare_item", "Tare items", "tare item"],
  ] as const) {
    const row = await first<{ id: string; name: string }>(
      `/api/masters/${kind}/register`,
      "records",
    );
    const at = `/masters?list=${kind}&task=`;
    list.push(
      {
        path: `${at}view:${row.id}`,
        place: "Masters",
        title: label,
        name: row.name,
        tab: row.name,
      },
      {
        path: `${at}edit:${row.id}`,
        place: "Masters",
        title: `Edit ${singular}`,
        tab: row.name,
      },
      { path: `${at}new`, place: "Masters", title: `Add ${singular}` },
    );
  }
  return list;
}

/** The heading a person reads: on a phone it stands in the floating header. */
const heading = (page: Page) =>
  page.evaluate((phone) => {
    const text = (element: Element | null | undefined) =>
      element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const seen = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .filter((element) => element.checkVisibility())
        .at(-1);
    if (phone) {
      const label = seen(".shell-page-topic-label:not([class*='leaving'])");
      return {
        place: text(label?.querySelector(".shell-page-topic-place")),
        title: text(label?.querySelector(".shell-page-topic-title")),
        all: text(label),
      };
    }
    const line = seen(".work-window-title-line") ?? seen(".page-title-line");
    return {
      place: text(line?.querySelector(".heading-place-name")),
      title: text(line?.querySelector("h1, h2")),
      all: text(line),
    };
  }, phoneLayout(page));

/** An open window takes the tabs behind it away from a screen reader. */
const workTab = (page: Page) =>
  page.locator('[role="tab"][aria-selected="true"]').first();

/** The sample has nobody but the developer. */
const USER = {
  name: "Ravi Kumar",
  phone: "9800000001",
  email: null,
  role: "admin",
  access: {
    orders: "hidden",
    job_work: "hidden",
    challans: "hidden",
    color_recipes: "hidden",
    masters: "hidden",
    delete: false,
  },
};

const AREAS = [
  ["orders and job work", /^\/(orders|job-work)\b|^\/$/],
  ["challans", /^\/challans\b/],
  ["masters", /^\/masters\b/],
  ["the other pages", /^\/(color-recipes|users|logs|recycle-bin|settings)\b/],
] as const;

for (const [area, paths] of AREAS)
  test(`headings of ${area}: one slash at most, and a record's name leads its details`, async ({
    page,
    sampleApi,
  }) => {
    test.setTimeout(90_000);
    const phone = phoneLayout(page);
    await sampleApi.request("http://test.local/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(USER),
    });
    const list = (
      await screens(
        async (path) =>
          (await (
            await sampleApi.request(`http://test.local${path}`)
          ).json()) as Record<string, never[]>,
      )
    ).filter(
      ({ path }) =>
        paths.test(path) &&
        // A PC's Settings is a popup with its own sections (work-pages.spec).
        (phone || !path.startsWith("/settings")),
    );
    expect(list.length).toBeGreaterThan(0);
    for (const { path, place = "", title, name, tab, details } of list) {
      await page.goto(path);
      await expect
        .poll(async () => heading(page), { message: path })
        .toMatchObject({ place, title });
      const { all } = await heading(page);
      // A phone has the place on a line of its own, without any slash.
      expect(all.split("/").length - 1, `${path}: ${all}`).toBe(
        place && !phone ? 1 : 0,
      );
      if (details)
        await page
          .getByRole("button", { name: "Details", exact: true })
          .click();
      if (name) {
        const lead = page.locator(".record-name").filter({ visible: true });
        await expect(lead, path).toHaveText(name);
        const facts = page.locator(".record-facts dd, .record-figures dd");
        for (const said of await facts.allTextContents())
          expect(said, `${path} says its name twice`).not.toBe(name);
      } else await expect(page.locator(".record-name")).toHaveCount(0);
      if (!phone && place)
        await expect(workTab(page), path).toHaveText(tab ?? title);
    }
  });

test("a new order and a new challan have their next number after a space, not a slash", async ({
  page,
}) => {
  for (const [path, place, title, tab] of [
    ["/orders?task=new", "Orders", /^New order ORD-\d+$/, "New order"],
    ["/challans?task=new", "Challans", /^New challan DC1-\d+$/, "New challan"],
    [
      "/challans?task=new&type=job_work",
      "Challans",
      /^New challan JW1-\d+$/,
      "New challan",
    ],
  ] as const) {
    await page.goto(path);
    await expect
      .poll(async () => (await heading(page)).title, { message: path })
      .toMatch(title);
    const read = await heading(page);
    expect(read.place).toBe(place);
    expect(read.all.split("/").length - 1).toBe(phoneLayout(page) ? 0 : 1);
    if (!phoneLayout(page)) await expect(workTab(page)).toHaveText(tab);
  }
});
