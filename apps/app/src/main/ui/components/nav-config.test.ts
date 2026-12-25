import { describe, expect, test } from "bun:test";
import { taskTabLabel } from "./nav-config";

describe("taskTabLabel", () => {
  test("names each order task layer", () => {
    expect(taskTabLabel("/orders", "/orders?task=new")).toBe("New order");
    expect(taskTabLabel("/orders", "/orders?task=detail:abc")).toBe("Order");
    expect(taskTabLabel("/orders", "/orders?task=edit:abc")).toBe("Edit order");
  });

  test("names each challan task layer", () => {
    expect(taskTabLabel("/challans", "/challans?task=new")).toBe("New challan");
    expect(taskTabLabel("/challans", "/challans?task=series")).toBe(
      "Challan series",
    );
    expect(taskTabLabel("/challans", "/challans?task=view:abc")).toBe(
      "Challan",
    );
    expect(taskTabLabel("/challans", "/challans?task=edit:abc")).toBe(
      "Edit challan",
    );
    expect(taskTabLabel("/challans", "/challans?task=draft:abc")).toBe(
      "Challan draft",
    );
  });

  test("names job work layers by the active tab", () => {
    expect(taskTabLabel("/job-work", "/job-work?task=new")).toBe("New send");
    expect(taskTabLabel("/job-work", "/job-work?tab=received&task=new")).toBe(
      "New receive",
    );
    expect(taskTabLabel("/job-work", "/job-work?task=series")).toBe(
      "Challan series",
    );
    expect(taskTabLabel("/job-work", "/job-work?task=view:abc")).toBe(
      "Job Work Challan",
    );
    expect(
      taskTabLabel("/job-work", "/job-work?tab=received&task=view:abc"),
    ).toBe("Job work receive");
    expect(taskTabLabel("/job-work", "/job-work?task=edit:abc")).toBe(
      "Edit send",
    );
    expect(
      taskTabLabel("/job-work", "/job-work?tab=received&task=edit:abc"),
    ).toBe("Edit receive");
  });

  test("names master form layers", () => {
    expect(taskTabLabel("/masters", "/masters?task=form")).toBe("Add master");
    expect(taskTabLabel("/masters", "/masters?task=form:abc")).toBe(
      "Edit master",
    );
  });

  test("reads the top of a stacked task list and ignores blank layers", () => {
    expect(taskTabLabel("/orders", "/orders?task=new,detail:abc")).toBe(
      "Order",
    );
    expect(taskTabLabel("/orders", "/orders?task= new , detail:abc ")).toBe(
      "Order",
    );
    expect(taskTabLabel("/orders", "/orders?task=,,,")).toBeNull();
  });

  test("returns null for plain, unknown, external or malformed addresses", () => {
    expect(taskTabLabel("/orders", "/orders")).toBeNull();
    expect(taskTabLabel("/orders", "/orders?task=unknown")).toBeNull();
    expect(taskTabLabel("/settings", "/settings?task=new")).toBeNull();
    expect(
      taskTabLabel("/orders", "https://example.com/orders?task=new"),
    ).toBeNull();
    expect(taskTabLabel("/orders", "//example.com/orders?task=new")).toBeNull();
    expect(taskTabLabel("/orders", "orders?task=new")).toBeNull();
    expect(taskTabLabel("/job-work", "/job-work?tab=received")).toBeNull();
  });
});
