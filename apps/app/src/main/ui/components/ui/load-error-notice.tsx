import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";

/**
 * The one error notice a panel shows when its read fails, with a single retry.
 * The retry spins in place instead of swapping its label, so a refetch never
 * moves the notice or changes its accessible name.
 */
export function LoadErrorNotice({
  message,
  busy,
  onRetry,
}: {
  message: string;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <ScreenNotice
      tone="error"
      action={
        <LoadingButton
          variant="outline"
          size="sm"
          onClick={onRetry}
          loading={busy}
        >
          Try again
        </LoadingButton>
      }
    >
      {message}
    </ScreenNotice>
  );
}
