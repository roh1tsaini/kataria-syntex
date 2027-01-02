import { PencilLine } from "lucide-react";
import { CHALLAN_SHEET } from "@/lib/pdf/pdf-file";
import { pdfShareTargets } from "@/lib/platform";
import {
  ChallanPaneSwitch,
  PaneSelectFrame,
  type ChallanPane,
} from "@/ui/components/challan-pane-switch";
import { DotsButton } from "@/ui/components/dots-button";
import { PdfPageSkeleton } from "@/ui/components/pdf-page-skeleton";
import { Button } from "@/ui/components/ui/button";
import { useAccess } from "@/ui/hooks/use-access";

const PAPERS: readonly ChallanPane[] = ["challan", "branded", "plain"];

/** `ChallanPaperPage` while the record or its code loads. */
export function ChallanPaperSkeleton({
  title,
  jobWork = false,
  only = false,
  onBack,
}: {
  title?: string;
  jobWork?: boolean;
  /** Opened from the record's own view, so there is no Details and no Edit. */
  only?: boolean;
  onBack: () => void;
}) {
  const access = useAccess(jobWork ? "job_work" : "challans");
  return (
    <PdfPageSkeleton
      title={title}
      onBack={onBack}
      {...CHALLAN_SHEET}
      shareTargets={pdfShareTargets()}
      more={
        <DotsButton place="bar" aria-label="More challan actions" disabled />
      }
      primary={
        access.edit &&
        !only && (
          <Button disabled>
            <PencilLine aria-hidden />
            Edit
          </Button>
        )
      }
      switcher={(place) =>
        place === "select" ? (
          <PaneSelectFrame value="challan" />
        ) : (
          <ChallanPaneSwitch
            place={place}
            value="challan"
            panes={only ? PAPERS : [...PAPERS, "details"]}
          />
        )
      }
    />
  );
}
