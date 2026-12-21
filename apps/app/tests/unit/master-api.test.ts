import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { restoreRecycleItem } from "../../src/main/lib/business-api";
import { deleteMasterRecord } from "../../src/main/lib/masters-api";
import { useMasters } from "../../src/main/store/masters";
import { testAdapter } from "./adapter";

beforeEach(() => {
  testAdapter();
});
afterEach(() => {
  mock.restore();
  useMasters.setState({
    loaded: false,
    companiesLoaded: false,
    companies: [],
    parties: [],
    qualities: [],
    activeCompanyId: null,
  });
});

describe("master delete requests", () => {
  test("deletes a master by kind and encoded id", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 204 }),
    );
    await deleteMasterRecord("party", "id/with space");
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://app.example.invalid/api/masters/party/id%2Fwith%20space",
    );
    expect(init?.method).toBe("DELETE");
  });
});

describe("recycle restore requests", () => {
  test("shared masters and color recipes omit the company query", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => Response.json({ status: "restored" }), {
        preconnect: () => {},
      }),
    );
    const shared: RecycleItem["entity"][] = [
      "company",
      "party",
      "quality",
      "color",
      "tare_item",
      "color_recipe",
    ];
    for (const entity of shared)
      await restoreRecycleItem("rec-1", entity, "ignored-company");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(
      shared.map(
        (entity) =>
          `https://app.example.invalid/api/recycle-bin/${entity}/rec-1/restore`,
      ),
    );
  });

  test("operational records still send the active company query", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ status: "restored" }),
    );
    await restoreRecycleItem("ord-1", "order", "comp-1");
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://app.example.invalid/api/recycle-bin/order/ord-1/restore?company=comp-1",
    );
  });
});

describe("master store delete", () => {
  test("deleting the active company switches to another remaining company", () => {
    useMasters.setState({
      companies: [
        { id: "a", name: "Alpha" },
        { id: "b", name: "Beta" },
      ],
      activeCompanyId: "a",
    });
    useMasters.getState().removeRecord("company", "a");
    expect(useMasters.getState().companies).toEqual([
      { id: "b", name: "Beta" },
    ]);
    expect(useMasters.getState().activeCompanyId).toBe("b");
  });

  test("deleting a non-active company keeps the active company", () => {
    useMasters.setState({
      companies: [
        { id: "a", name: "Alpha" },
        { id: "b", name: "Beta" },
      ],
      activeCompanyId: "b",
    });
    useMasters.getState().removeRecord("company", "a");
    expect(useMasters.getState().companies).toEqual([
      { id: "b", name: "Beta" },
    ]);
    expect(useMasters.getState().activeCompanyId).toBe("b");
  });

  test("deleting parties and qualities removes them from picker stores", () => {
    useMasters.setState({
      parties: [
        { id: "p1", name: "Party 1" },
        { id: "p2", name: "Party 2" },
      ],
      qualities: [
        { id: "q1", name: "150D" },
        { id: "q2", name: "300D" },
      ],
    });
    useMasters.getState().removeRecord("party", "p1");
    useMasters.getState().removeRecord("quality", "q2");
    expect(useMasters.getState().parties).toEqual([
      { id: "p2", name: "Party 2" },
    ]);
    expect(useMasters.getState().qualities).toEqual([
      { id: "q1", name: "150D" },
    ]);
  });
});
