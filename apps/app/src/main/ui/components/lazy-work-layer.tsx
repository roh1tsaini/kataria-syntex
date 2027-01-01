import { Suspense, type ReactNode } from "react";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { LazyLoadBoundary } from "./ui/lazy-boundary";
import { WorkPage } from "./work-page";

/** An opened page that could not load: try again where that can help, else close. */
export function WorkLayerError({
  title,
  message = "This page could not load. Close it and try again.",
  width = "compact",
  onBack,
  onRetry,
}: {
  title: string;
  message?: string;
  width?: "compact" | "form" | "wide";
  onBack: () => void;
  onRetry?: () => void;
}) {
  return (
    <WorkPage id="work-error" width={width} title={title} onBack={onBack}>
      <ScreenNotice
        tone="error"
        action={
          <Button variant="outline" size="sm" onClick={onRetry ?? onBack}>
            {onRetry ? "Try again" : "Close"}
          </Button>
        }
      >
        {message}
      </ScreenNotice>
    </WorkPage>
  );
}

/** A page opened over a list, from its own code: its frame first, then itself. */
export function LazyWorkLayer({
  title,
  width,
  skeleton,
  onBack,
  children,
}: {
  title: string;
  width?: "compact" | "form" | "wide";
  skeleton: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <LazyLoadBoundary
      fallback={<WorkLayerError title={title} width={width} onBack={onBack} />}
    >
      <Suspense fallback={skeleton}>{children}</Suspense>
    </LazyLoadBoundary>
  );
}
