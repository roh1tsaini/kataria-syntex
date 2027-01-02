import { useEffect, useId, useState } from "react";
import { MAX_STATION_NAME } from "@kataria-syntex/shared/printing-core";
import { desktopBridge } from "@/lib/platform";
import { SettingsGroup, SettingsRow } from "@/ui/components/settings-group";
import { Input } from "@/ui/components/ui/input";
import { Switch } from "@/ui/components/ui/switch";
import type { StationStatus } from "../../../../electron/station/station";
import "./print-sheet.css";

const STATION_STORAGE_KEY = "desktop-print-station";

/** This PC as a print station as last seen, so Settings keeps its rows still. */
function readRememberedStation(): StationStatus | null {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(STATION_STORAGE_KEY) ?? "null",
    );
    if (
      typeof saved === "object" &&
      saved !== null &&
      "id" in saved &&
      typeof saved.id === "string" &&
      "name" in saved &&
      typeof saved.name === "string" &&
      "on" in saved &&
      typeof saved.on === "boolean" &&
      "hasPrinter" in saved &&
      typeof saved.hasPrinter === "boolean"
    )
      return {
        id: saved.id,
        name: saved.name,
        on: saved.on,
        hasPrinter: saved.hasPrinter,
      };
  } catch {
    // Unreadable storage falls back to waiting for the bridge answer.
  }
  return null;
}

function writeRememberedStation(next: StationStatus) {
  try {
    localStorage.setItem(STATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Memory state still reflects the current session.
  }
}

export const STATION_LABEL = "Print from other devices";
const STATION_NAME_LABEL = "Name of this PC";

function stationHint(
  station: StationStatus | null,
  error: string | null,
): string {
  if (error) return error;
  if (!station) return "Checking…";
  return station.hasPrinter
    ? "Phones, the website and other PCs can print here while this app is open or in the tray."
    : "This PC has no printer.";
}

/** This PC prints for phones, the website and other PCs. */
export function PrintStationSettings() {
  const bridge = desktopBridge();
  const labelId = useId();
  const nameId = useId();
  const [station, setStation] = useState<StationStatus | null>(
    readRememberedStation,
  );
  const [name, setName] = useState(station?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.getStation().then(
      (next) => {
        writeRememberedStation(next);
        if (!active) return;
        setStation(next);
        setName((typed) => typed || next.name);
      },
      () => {
        if (active) setError("Could not read the printing setting");
      },
    );
    return () => {
      active = false;
    };
  }, [bridge]);

  if (!bridge) return null;
  const change = async (patch: Partial<Pick<StationStatus, "on" | "name">>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await bridge.setStation(patch);
      writeRememberedStation(next);
      setStation(next);
      setName(next.name);
    } catch {
      setError("Could not change the printing setting");
    } finally {
      setBusy(false);
    }
  };
  /** An empty name goes back to the one it had. */
  const saveName = () => {
    const typed = name.trim();
    if (!typed) setName(station?.name ?? "");
    else if (typed !== station?.name) void change({ name: typed });
  };

  return (
    <SettingsGroup>
      <SettingsRow
        id="setting-print-station"
        label={STATION_LABEL}
        labelId={labelId}
        tone={error ? "error" : undefined}
        hint={stationHint(station, error)}
      >
        <Switch
          aria-labelledby={labelId}
          checked={Boolean(station?.hasPrinter && station.on)}
          disabled={!station?.hasPrinter || busy}
          onCheckedChange={(on) => void change({ on })}
        />
      </SettingsRow>
      <SettingsRow
        id="setting-pc-name"
        label={STATION_NAME_LABEL}
        labelId={nameId}
      >
        <Input
          aria-labelledby={nameId}
          className="print-station-name"
          value={name}
          maxLength={MAX_STATION_NAME}
          autoComplete="off"
          spellCheck={false}
          disabled={!station}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** The same rows before Settings has loaded. */
export function PrintStationSkeleton() {
  if (!desktopBridge()) return null;
  const station = readRememberedStation();
  return (
    <SettingsGroup>
      <SettingsRow label={STATION_LABEL} hint={stationHint(station, null)}>
        <Switch
          aria-label={STATION_LABEL}
          checked={Boolean(station?.hasPrinter && station.on)}
          disabled
          onCheckedChange={() => undefined}
        />
      </SettingsRow>
      <SettingsRow label={STATION_NAME_LABEL}>
        <Input
          aria-label={STATION_NAME_LABEL}
          className="print-station-name"
          value={station?.name ?? ""}
          disabled
          readOnly
        />
      </SettingsRow>
    </SettingsGroup>
  );
}
