import {
  CHALLAN_SERIES,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";

export const CHALLAN_TYPE_ITEMS: {
  value: ChallanType;
  label: string;
  series: string;
}[] = [
  {
    value: "delivery",
    label: "Delivery challan (DC1)",
    series: CHALLAN_SERIES.delivery,
  },
  { value: "custom", label: "Custom challan", series: CHALLAN_SERIES.custom },
];
