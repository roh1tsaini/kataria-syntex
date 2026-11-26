import { registerDataCache } from "@kataria-syntex/app-core";
import type { WeightUnit } from "@/ui/lib/weight-scan";

type ReceiptPicks = { senderId: string | null; unit: WeightUnit };

const picksByCompany = new Map<string, ReceiptPicks>();
registerDataCache(() => picksByCompany.clear());

export function readRawReceiptPicks(companyId: string | null) {
  return companyId ? picksByCompany.get(companyId) : undefined;
}

export function rememberRawReceiptPicks(
  companyId: string,
  picks: ReceiptPicks,
) {
  picksByCompany.set(companyId, picks);
}
