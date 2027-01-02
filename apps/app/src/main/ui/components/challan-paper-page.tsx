import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PencilLine, Printer } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  challanLabels,
  challanPaper,
  hasLabels,
  onPaperSourcesEdited,
  printPaper,
  sharePaper,
  warmChallanPaper,
  type PaperRecord,
} from "@/lib/challan-paper";
import { CHALLAN_SHEET, LABEL_SHEET, type PdfFile } from "@/lib/pdf/pdf-file";
import { pdfShareTargets } from "@/lib/platform";
import { warmLater } from "@/lib/warm-code";
import { usePrintChoice, usePrintStations } from "@/ui/hooks/use-print-choice";
import { ChallanPaneSelect } from "@/ui/components/challan-pane-select";
import {
  ChallanPaneSwitch,
  type ChallanPane,
} from "@/ui/components/challan-pane-switch";
import { PdfPage } from "@/ui/components/pdf-page";
import { Button } from "@/ui/components/ui/button";

warmLater(warmChallanPaper);

type PaperKind = Exclude<ChallanPane, "details">;

const makePaper = (record: PaperRecord, kind: PaperKind) =>
  kind === "challan"
    ? challanPaper(record)
    : challanLabels(record, kind === "branded");

/** Goes up when the terms, the firm or a party is saved while the paper is
 *  open, such as in Settings over it. */
function useSourceEdits(companyId: string): number {
  const [edits, setEdits] = useState(0);
  useEffect(
    () => onPaperSourcesEdited(companyId, () => setEdits((count) => count + 1)),
    [companyId],
  );
  return edits;
}

/** One PDF of a saved challan, made once it is `wanted`. It is made again only
 *  when the record or what prints with it changes, and the old paper stays on
 *  screen until the new one is ready. */
function usePaper(
  record: PaperRecord,
  edits: number,
  kind: PaperKind,
  wanted = true,
) {
  const key = `${record.kind}:${record.id}:${record.revision}:${record.challanNo}:${edits}`;
  const [made, setMade] = useState<{ key: string; file: PdfFile } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [trying, setTrying] = useState(false);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    makePaper(record, kind).then(
      (file) => {
        if (!current) return;
        setTrying(false);
        setFailed(null);
        setMade({ key, file });
      },
      (error: unknown) => {
        if (!current) return;
        setTrying(false);
        setFailed({
          key,
          error: friendlyError(
            error,
            kind === "challan"
              ? "Could not open the challan."
              : "Could not open the labels.",
          ),
        });
      },
    );
    return () => {
      current = false;
    };
    // `key` stands for the record: a quiet refresh hands over an equal copy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, kind, wanted, attempt]);

  return {
    /** What is printed and sent is never the paper of an older save. */
    current: made?.key === key ? made.file : () => makePaper(record, kind),
    page: {
      id: kind,
      file: made?.file ?? null,
      error: failed?.key === key ? failed.error : null,
      loading: trying,
      onRetry: () => {
        setTrying(true);
        setAttempt((value) => value + 1);
      },
    },
  };
}

/**
 * A saved challan as its paper, with its carton labels and the record's own
 * details one tap away.
 * Delivery, job work and print only challans all open here.
 */
export function ChallanPaperPage({
  id,
  record,
  title,
  onBack,
  moreLabel,
  edit,
  remove,
  details,
  overlays,
}: {
  id: string;
  record: PaperRecord;
  title: string;
  onBack: () => void;
  moreLabel: string;
  /** Left out without the right to edit. Waits while `onClick` is missing. */
  edit?: { label: string; onClick?: () => void };
  remove?: { label: string; onClick?: () => void };
  /** The record view behind "Details". Without it there are only papers. */
  details?: ReactNode;
  /** Popups opened from the details. */
  overlays?: ReactNode;
}) {
  const navigate = useNavigate();
  const [pane, setPane] = useState<ChallanPane>("challan");
  const [busy, setBusy] = useState<"print" | "share" | null>(null);
  const [near, setNear] = useState(false);
  const labels = hasLabels(record);
  const edits = useSourceEdits(record.companyId);
  const challan = usePaper(record, edits, "challan");
  const branded = usePaper(record, edits, "branded", labels && near);
  const plain = usePaper(record, edits, "plain", labels && near);
  const papers = { challan, branded, plain };
  // Behind the details the buttons still take the challan.
  const showing = pane === "details" || !labels ? "challan" : pane;
  const paper = papers[showing];
  const name = showing === "challan" ? "challan" : "labels";
  const panes: ChallanPane[] = [
    "challan",
    ...(labels ? (["branded", "plain"] as const) : []),
    ...(details ? (["details"] as const) : []),
  ];
  const choice = {
    value: pane,
    panes,
    onChange: (next: ChallanPane) => {
      setNear(true);
      setPane(next);
    },
    onNear: () => setNear(true),
  };
  const during = useCallback(
    async (kind: "print" | "share", work: () => Promise<void>) => {
      setBusy(kind);
      await work();
      setBusy(null);
    },
    [],
  );

  const { stations, ask } = usePrintStations();
  const { print, printOn, dialog } = usePrintChoice();
  const printShown = () =>
    void during("print", () => printPaper(paper.current, name));

  return (
    <PdfPage
      id={id}
      title={title}
      onBack={onBack}
      papers={[
        { ...CHALLAN_SHEET, ...challan.page },
        { ...LABEL_SHEET, ...branded.page },
        { ...LABEL_SHEET, ...plain.page },
      ]}
      showing={showing}
      onPrint={printShown}
      places={{
        stations,
        onOpen: ask,
        onPick: (station) => printOn(record, showing, station),
        onAsk: () => print(record, showing, printShown),
      }}
      onShare={(target) =>
        void during("share", () =>
          sharePaper(paper.current, target, navigate, name),
        )
      }
      shareTargets={pdfShareTargets()}
      busy={busy}
      menu={{
        label: moreLabel,
        items: [
          {
            id: "print-triplicate",
            label: "Print 3 copies",
            icon: Printer,
            disabled: busy !== null,
            onSelect: () =>
              print(
                record,
                "challan_3",
                () =>
                  void during("print", () =>
                    printPaper(() =>
                      challanPaper(record, { triplicate: true }),
                    ),
                  ),
              ),
          },
        ],
      }}
      primary={
        edit && (
          <Button
            aria-label={edit.label}
            disabled={!edit.onClick}
            onClick={edit.onClick}
          >
            <PencilLine aria-hidden />
            Edit
          </Button>
        )
      }
      remove={remove}
      switcher={
        panes.length > 1
          ? (place) =>
              place === "select" ? (
                <ChallanPaneSelect {...choice} />
              ) : (
                <ChallanPaneSwitch {...choice} place={place} />
              )
          : undefined
      }
      overlays={
        <>
          {overlays}
          {dialog}
        </>
      }
    >
      {pane === "details" ? details : undefined}
    </PdfPage>
  );
}
