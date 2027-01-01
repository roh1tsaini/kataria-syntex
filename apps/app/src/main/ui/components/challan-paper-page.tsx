import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PencilLine, Printer, Trash } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  challanPaper,
  printPaper,
  sharePaper,
  warmChallanPaper,
  type PaperRecord,
} from "@/lib/challan-paper";
import { CHALLAN_SHEET, type PdfFile } from "@/lib/pdf/pdf-file";
import { pdfShareTargets } from "@/lib/platform";
import { warmLater } from "@/lib/warm-code";
import {
  ChallanPaneSwitch,
  type ChallanPane,
} from "@/ui/components/challan-pane-switch";
import { MoreMenu } from "@/ui/components/more-menu";
import { PdfPage } from "@/ui/components/pdf-page";
import { Button } from "@/ui/components/ui/button";

warmLater(warmChallanPaper);

/** The PDF of a saved challan. It is made again only when the record changes,
 *  and the old paper stays on screen until the new one is ready. */
function usePaper(record: PaperRecord) {
  const key = `${record.kind}:${record.id}:${record.revision}:${record.challanNo}`;
  const [made, setMade] = useState<{ key: string; file: PdfFile } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [trying, setTrying] = useState(false);

  useEffect(() => {
    let wanted = true;
    challanPaper(record).then(
      (file) => {
        if (!wanted) return;
        setTrying(false);
        setFailed(null);
        setMade({ key, file });
      },
      (error: unknown) => {
        if (!wanted) return;
        setTrying(false);
        setFailed({
          key,
          error: friendlyError(error, "Could not open the challan."),
        });
      },
    );
    return () => {
      wanted = false;
    };
    // `key` stands for the record: a quiet refresh hands over an equal copy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  return {
    shown: made?.file ?? null,
    /** What is printed and sent is never the paper of an older save. */
    current: made?.key === key ? made.file : () => challanPaper(record),
    error: failed?.key === key ? failed.error : null,
    trying,
    retry: () => {
      setTrying(true);
      setAttempt((value) => value + 1);
    },
  };
}

/**
 * A saved challan as its paper, with the record's own details one tap away.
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
  /** The record view behind "Details". Without it there is only the paper. */
  details?: ReactNode;
  /** Popups opened from the details. */
  overlays?: ReactNode;
}) {
  const navigate = useNavigate();
  const [pane, setPane] = useState<ChallanPane>("paper");
  const [busy, setBusy] = useState<"print" | "share" | null>(null);
  const paper = usePaper(record);
  const during = useCallback(
    async (kind: "print" | "share", work: () => Promise<void>) => {
      setBusy(kind);
      await work();
      setBusy(null);
    },
    [],
  );

  return (
    <PdfPage
      id={id}
      title={title}
      onBack={onBack}
      {...CHALLAN_SHEET}
      file={paper.shown}
      loading={paper.trying}
      error={paper.error}
      onRetry={paper.retry}
      onPrint={() => void during("print", () => printPaper(paper.current))}
      onShare={(target) =>
        void during("share", () => sharePaper(paper.current, target, navigate))
      }
      shareTargets={pdfShareTargets()}
      busy={busy}
      more={
        <MoreMenu
          label={moreLabel}
          items={[
            {
              id: "print-triplicate",
              label: "Print 3 copies",
              icon: Printer,
              disabled: busy !== null,
              onSelect: () =>
                void during("print", () =>
                  printPaper(() => challanPaper(record, { triplicate: true })),
                ),
            },
          ]}
        />
      }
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
      danger={
        remove && (
          <Button
            variant="destructive-outline"
            disabled={!remove.onClick}
            onClick={remove.onClick}
          >
            <Trash aria-hidden />
            {remove.label}
          </Button>
        )
      }
      switcher={
        details && <ChallanPaneSwitch value={pane} onChange={setPane} />
      }
      overlays={overlays}
    >
      {pane === "details" ? details : undefined}
    </PdfPage>
  );
}
