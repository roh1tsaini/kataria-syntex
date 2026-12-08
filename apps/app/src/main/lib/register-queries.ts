// Re-export only: masterListQuery moved to masters-api so the boot graph
// stays off this chunk. Non-boot importers keep using this path.
export { masterListQuery } from "@/lib/masters-api";
