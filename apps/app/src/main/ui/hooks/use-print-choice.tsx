import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  PrintDocument,
  PrintStation,
} from "@kataria-syntex/shared/printing-core";
import {
  challanLabels,
  challanPaper,
  printPaper,
  type PaperRecord,
} from "@/lib/challan-paper";
import { lazyRoute } from "@/lib/lazy-route";
import { findPrintStations, printStationsQuery } from "@/lib/print-stations";
import { registerAccountKey } from "@/lib/query";
import { LazySheetBoundary } from "@/ui/components/ui/lazy-overlay-error";

const PrintSheet = lazyRoute(() =>
  import("@/ui/components/print-sheet").then((module) => ({
    default: module.PrintSheet,
  })),
);

type Ask = {
  record: PaperRecord;
  document: PrintDocument;
  /** Prints here, as without any PC. */
  local: () => void;
  stations: readonly PrintStation[];
  /** Null asks where first. */
  station: PrintStation | null;
};

const printHere =
  (record: PaperRecord, document: PrintDocument): (() => void) =>
  () =>
    void printPaper(
      () =>
        document === "branded" || document === "plain"
          ? challanLabels(record, document === "branded")
          : challanPaper(record, { triplicate: document === "challan_3" }),
      document === "branded" || document === "plain" ? "labels" : "challan",
    );

/**
 * Print, wherever it stands: on this device at once while no PC is online,
 * else with the choice of where. `dialog` goes inside the page or window that
 * prints, so a popup over a popup stays one.
 */
export function usePrintChoice(): {
  print: (
    record: PaperRecord,
    document: PrintDocument,
    local?: () => void,
  ) => void;
  printOn: (
    record: PaperRecord,
    document: PrintDocument,
    station: PrintStation,
  ) => void;
  dialog: ReactNode;
} {
  const [ask, setAsk] = useState<Ask | null>(null);
  const mounted = useRef(true);
  const asking = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const print = useCallback(
    (
      record: PaperRecord,
      document: PrintDocument,
      local = printHere(record, document),
    ) => {
      if (asking.current) return;
      asking.current = true;
      void findPrintStations().then((stations) => {
        asking.current = false;
        if (stations.length === 0) local();
        else if (mounted.current)
          setAsk({ record, document, local, stations, station: null });
      });
    },
    [],
  );
  const printOn = useCallback(
    (record: PaperRecord, document: PrintDocument, station: PrintStation) =>
      setAsk({
        record,
        document,
        local: printHere(record, document),
        stations: [station],
        station,
      }),
    [],
  );
  const close = useCallback(() => setAsk(null), []);

  return {
    print,
    printOn,
    dialog: ask && (
      <LazySheetBoundary title="Print" onClose={close}>
        <Suspense fallback={null}>
          <PrintSheet {...ask} onClose={close} />
        </Suspense>
      </LazySheetBoundary>
    ),
  };
}

/** The PCs online, for a page that shows a paper. It asks when the page opens,
 *  when the person comes back to the app and when `ask` is called, never on a
 *  timer. */
export function usePrintStations(): {
  stations: readonly PrintStation[];
  ask: () => void;
} {
  const account = useAuth((state) => registerAccountKey(state.user));
  const { data, isError, refetch } = useQuery({
    ...printStationsQuery(account),
    enabled: account !== null,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const stations = isError ? NONE : (data ?? NONE);
  useEffect(() => {
    if (stations.length > 0) void PrintSheet.preload().catch(() => undefined);
  }, [stations]);
  const ask = useCallback(() => void refetch(), [refetch]);
  return { stations, ask };
}
const NONE: readonly PrintStation[] = [];

/** Set by the shell, for a print that outlives the form that asked for it. */
let shellPrint: ((record: PaperRecord) => void) | null = null;

export function printSaved(record: PaperRecord): void {
  (shellPrint ?? ((saved) => printHere(saved, "challan")()))(record);
}

export function PrintChoiceHost() {
  const { print, dialog } = usePrintChoice();
  useEffect(() => {
    shellPrint = (record) => print(record, "challan");
    return () => {
      shellPrint = null;
    };
  }, [print]);
  return dialog;
}
