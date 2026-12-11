import { useEffect, useMemo, useState } from "react";
import { RotateCcwClock } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { ColourProgramHistoryPayload } from "@kataria-syntex/shared/colour-program";
import { fetchColourProgramHistory } from "@/lib/business-api";
import { colourProgramFields } from "@/ui/components/history-diff";
import { HistoryVersionCard } from "@/ui/components/history-version-card";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";

/** Colour program entries have no restore, so cards never call this. */
const noopRestore = () => undefined;

/**
 * One color program entry's retained changes: the shared version cards
 * newest first, each showing the planned facts that changed.
 */
export function ColourProgramHistoryPage({
  entryId,
  description,
  onBack,
}: {
  entryId: string;
  description: string;
  onBack: () => void;
}) {
  const [history, setHistory] = useState<ColourProgramHistoryPayload | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    void fetchColourProgramHistory(entryId)
      .then((result) => {
        if (alive) {
          setHistory(result);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      });
    return () => {
      alive = false;
    };
  }, [entryId, reload]);

  // Extract each version's diff fields once per loaded history, so a parent
  // re-render does not re-extract every card.
  const cards = useMemo(() => {
    if (!history) return [];
    return history.versions.map((version, index) => ({
      version: version.version,
      kind: version.kind,
      at: version.at,
      byName: version.byName,
      isCurrent: index === 0,
      before:
        version.before == null
          ? version.before
          : colourProgramFields(version.before),
      after: colourProgramFields(version.data),
    }));
  }, [history]);

  return (
    <WorkPage
      id="colour-program-history"
      width="compact"
      title="Change history"
      description={description}
      onBack={onBack}
    >
      <div className="history-page-body">
        <p className="mb-3 text-(length:--text-meta) text-muted-foreground">
          Saved changes are kept for 30 days.
        </p>
        {error && (
          <ScreenNotice
            tone="error"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => setReload((value) => value + 1)}
              >
                Try again
              </Button>
            }
          >
            {error}
          </ScreenNotice>
        )}
        {history === null && !error ? (
          <div
            role="status"
            aria-label="Loading history…"
            className="flex flex-col gap-3"
          >
            {Array.from({ length: 2 }, (_, index) => (
              <div key={index} aria-hidden className="history-version">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="ml-auto h-3 w-16" />
                </div>
                <Skeleton className="mt-2 h-3 w-28" />
                <Skeleton className="mt-3 h-12 w-full" />
              </div>
            ))}
          </div>
        ) : history?.versions.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <RotateCcwClock aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No saved changes yet</EmptyTitle>
              <EmptyDescription>
                Changes to this record appear here as they are saved.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ol className="flex flex-col gap-3">
            {cards.map((card) => (
              <HistoryVersionCard
                key={card.version}
                version={card.version}
                kind={card.kind}
                at={card.at}
                byName={card.byName}
                isCurrent={card.isCurrent}
                before={card.before}
                after={card.after}
                canRestore={false}
                restoring={false}
                mutationPending={false}
                onRestore={noopRestore}
              />
            ))}
          </ol>
        )}
      </div>
    </WorkPage>
  );
}
