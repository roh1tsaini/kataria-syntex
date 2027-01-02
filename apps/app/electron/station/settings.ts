/** This PC as a print station: its lasting id, its name and the switch. */
import { app } from "electron";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { MAX_STATION_NAME } from "@kataria-syntex/shared/printing-core";
import { replaceFile } from "../state";

export type StationSettings = { id: string; name: string; on: boolean };

const file = () => join(app.getPath("userData"), "print-station.json");
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function cleanStationName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_STATION_NAME)
    .trim();
  return name || null;
}

const computerName = () =>
  cleanStationName(hostname().replace(/\.(?:local|lan|home)$/i, "")) ?? "PC";

let held: StationSettings | null = null;

export async function readStationSettings(): Promise<StationSettings> {
  if (held) return held;
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(await readFile(file(), "utf8"));
    if (value !== null && typeof value === "object")
      saved = value as Record<string, unknown>;
  } catch {
    // First start, or a file nobody can read: as new.
  }
  const known = typeof saved.id === "string" && UUID.test(saved.id);
  held = {
    id: known ? String(saved.id) : randomUUID(),
    name: cleanStationName(saved.name) ?? computerName(),
    on: saved.on !== false,
  };
  if (!known) await saveStationSettings({});
  return held;
}

let writes: Promise<void> = Promise.resolve();

export async function saveStationSettings(
  patch: Partial<StationSettings>,
): Promise<StationSettings> {
  held = { ...(held ?? (await readStationSettings())), ...patch };
  const text = JSON.stringify(held);
  const write = writes.then(() => replaceFile(file(), text));
  writes = write.catch(() => undefined);
  await write;
  return held;
}
