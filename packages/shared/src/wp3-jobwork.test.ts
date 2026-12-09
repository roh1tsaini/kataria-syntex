import { describe, expect, test } from "bun:test";
import {
  colourProgramCreateSchema,
  colourProgramDeliveryCreateSchema,
  colourProgramStatus,
  colourProgramUpdateSchema,
  computeColourProgramPendingKg,
  computeWorkerQualityLedger,
  jobChallanHtml,
  jobSendAllowanceDifferenceKg,
  jobSendExpectedReturnKg,
  jobSendSchema,
  normalizeQualityKey,
  requiresWorkerArrivalCorrectionReason,
  workerArrivalCreateSchema,
} from "./index";

describe("WP-3 shared contracts", () => {
  test("job send allowance computes expected return and allowance target difference", () => {
    expect(jobSendExpectedReturnKg(100, 20)).toBe(120);
    expect(jobSendExpectedReturnKg(100, null)).toBe(100);
    expect(jobSendAllowanceDifferenceKg(120, 100, 20)).toBe(0);
    expect(jobSendAllowanceDifferenceKg(118.5, 100, 20)).toBe(-1.5);

    const parsed = jobSendSchema.parse({
      id: crypto.randomUUID(),
      companyId: "company-1",
      date: "2026-11-26",
      workerId: "worker-1",
      sourceBatchId: "batch-1",
      material: "raw",
      grossKg: 100,
      manualLessKg: 0,
      allowanceKg: 20,
      cones: null,
      bags: 0,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: ["color-1"],
      colorPlans: [
        {
          colorId: "color-1",
          plannedKg: 120,
          deliveryPartyId: "party-1",
          brokerId: "broker-1",
        },
      ],
      remarks: null,
    });
    expect(parsed.allowanceKg).toBe(20);
    expect(parsed.colorPlans?.[0]?.plannedKg).toBe(120);
  });

  test("job send and colour program kg inputs reject more than three decimals", () => {
    const sendInput = {
      id: crypto.randomUUID(),
      companyId: "company-1",
      date: "2026-11-26",
      workerId: "worker-1",
      sourceBatchId: "batch-1",
      material: "raw" as const,
      grossKg: 100,
      manualLessKg: 0,
      cones: null,
      bags: 0,
      tubeTareId: null,
      bagTareId: null,
      colorIds: ["color-1"],
      remarks: null,
    };
    expect(jobSendSchema.safeParse(sendInput).success).toBe(true);
    expect(
      jobSendSchema.safeParse({ ...sendInput, grossKg: 10.1234 }).success,
    ).toBe(false);
    expect(
      jobSendSchema.safeParse({ ...sendInput, manualLessKg: 0.0004 }).success,
    ).toBe(false);
    expect(
      jobSendSchema.safeParse({ ...sendInput, allowanceKg: 1.2345 }).success,
    ).toBe(false);
    expect(
      jobSendSchema.safeParse({
        ...sendInput,
        colorPlans: [
          {
            colorId: "color-1",
            plannedKg: 5.0005,
            deliveryPartyId: null,
            brokerId: null,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      jobSendSchema.safeParse({ ...sendInput, grossKg: 10.123 }).success,
    ).toBe(true);

    const entryInput = {
      id: crypto.randomUUID(),
      companyId: "company-1",
      date: "2026-11-26",
      plannedKg: 5,
    };
    expect(colourProgramCreateSchema.safeParse(entryInput).success).toBe(true);
    expect(
      colourProgramCreateSchema.safeParse({ ...entryInput, plannedKg: 5.0005 })
        .success,
    ).toBe(false);
    expect(
      colourProgramUpdateSchema.safeParse({
        ...entryInput,
        revision: 1,
        plannedKg: 5.0005,
      }).success,
    ).toBe(false);
    expect(
      colourProgramDeliveryCreateSchema.safeParse({
        id: crypto.randomUUID(),
        companyId: "company-1",
        entryId: crypto.randomUUID(),
        date: "2026-11-26",
        kg: 1.2345,
      }).success,
    ).toBe(false);
    expect(
      colourProgramDeliveryCreateSchema.safeParse({
        id: crypto.randomUUID(),
        companyId: "company-1",
        entryId: crypto.randomUUID(),
        date: "2026-11-26",
        kg: 1.234,
      }).success,
    ).toBe(true);
  });

  test("color program pending calculation keeps signed pending and status", () => {
    expect(computeColourProgramPendingKg(240, 100)).toBe(140);
    expect(colourProgramStatus(240, 0)).toBe("pending");
    expect(colourProgramStatus(240, 100)).toBe("partial");
    expect(colourProgramStatus(240, 240)).toBe("delivered");
    expect(computeColourProgramPendingKg(240, 245.5)).toBe(-5.5);
    expect(colourProgramStatus(240, 245.5)).toBe("delivered");
  });

  test("worker quality ledger supports Opening + Out - Returned = Closing with negative over-returns", () => {
    expect(normalizeQualityKey("  300 LICHI  ")).toBe("300 LICHI");
    expect(normalizeQualityKey(null)).toBe("Unspecified");

    const ledger = computeWorkerQualityLedger({
      openings: [{ quality: "150/48", openingKg: 50 }],
      sends: [
        { quality: "150/48", netKg: 100 },
        { quality: "300 LICHI", netKg: 120 },
      ],
      returns: [
        { quality: "150/48", netKg: 229.75 },
        { quality: "300 LICHI", netKg: 95 },
      ],
    });

    expect(ledger.rows).toEqual([
      {
        quality: "150/48",
        openingKg: 50,
        outKg: 100,
        returnedKg: 229.75,
        closingKg: -79.75,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 0,
        overReturned: true,
      },
      {
        quality: "300 LICHI",
        openingKg: 0,
        outKg: 120,
        returnedKg: 95,
        closingKg: 25,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 0,
        overReturned: false,
      },
    ]);
    expect(ledger.totals).toEqual({
      openingKg: 50,
      outKg: 220,
      returnedKg: 324.75,
      closingKg: -54.75,
      unweighedReturnCount: 0,
    });
  });

  test("worker arrival invoice number allows late entry without reason and guards edits with reason", () => {
    const base = workerArrivalCreateSchema.parse({
      id: crypto.randomUUID(),
      companyId: "c1",
      workerId: "w1",
      date: "2026-11-26",
      challanNo: "J/2481",
      workerInvoiceNo: null,
      notes: null,
      measurements: { grossKg: null, tareKg: null, netKg: 50 },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "needs_matching",
          recovered: false,
          qcStatus: "unchecked",
          lotNo: null,
          denier: "300 LICHI",
          colorId: null,
          bags: null,
          cones: null,
          measurements: { grossKg: null, tareKg: null, netKg: 50 },
          sourceLinks: [],
        },
      ],
    });
    const addedInvoice = { ...base, workerInvoiceNo: "25020722" };
    expect(requiresWorkerArrivalCorrectionReason(base, addedInvoice)).toBe(
      false,
    );
    const changedInvoice = { ...addedInvoice, workerInvoiceNo: "25020799" };
    expect(
      requiresWorkerArrivalCorrectionReason(addedInvoice, changedInvoice),
    ).toBe(true);
  });

  test("job challan prints allowance and planned delivery summary when provided", () => {
    const html = jobChallanHtml(
      {
        number: "JW1-12",
        date: "2026-11-26",
        companyName: "Kataria Syntex",
        companyAddress: null,
        companyGstin: null,
        companyPan: null,
        companyMobile: null,
        companyTerms: null,
        workerName: "Surat Dye Works",
        workerAddress: null,
        workerGstin: null,
        ownerName: "Kataria Syntex",
        bags: 4,
        cones: 80,
        grossKg: 102,
        lessKg: 2,
        netKg: 100,
        allowanceKg: 20,
        denier: "300 LICHI",
        lotNo: "KS-1001",
        tubeTare: null,
        bagTare: null,
        manualLess: true,
        remarks: null,
        byName: "Staff",
        rows: [
          {
            cones: 80,
            colorName: "SKY-60L",
            plannedKg: 120,
            deliveryPartyName: "Shah Textiles",
          },
        ],
      },
      true,
    );
    expect(html).toContain("Expected return (incl. +20 kg allowance): 120 kg");
    expect(html).toContain("120 kg");
    expect(html).toContain("Shah Textiles");
  });
});
