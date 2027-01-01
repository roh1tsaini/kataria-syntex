import { FileQuestionMark } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { recordGone } from "@/lib/record-gone";
import { RegisterEmpty } from "./register-controls";
import { Button } from "./ui/button";
import { LoadErrorNotice } from "./ui/load-error-notice";
import { WorkPage } from "./work-page";

/**
 * In place of a record that could not open. One that is gone never loads on a
 * second try, so it gets the way back instead of a retry.
 */
export function RecordUnavailable({
  name,
  register,
  restorable,
  error,
  busy = false,
  onRetry,
  onBack,
}: {
  /** What one is called: "Challan". */
  name: string;
  /** Its list, as in "Back to challans". */
  register: string;
  /** This person has the Recycle bin for it. */
  restorable: boolean;
  /** Left out when the record is known to be gone. */
  error?: unknown;
  busy?: boolean;
  onRetry?: () => void;
  onBack: () => void;
}) {
  const failed = error && !recordGone(error);
  return (
    <WorkPage
      id="record-unavailable"
      width="compact"
      view
      title={name}
      onBack={onBack}
    >
      {failed && onRetry ? (
        <LoadErrorNotice
          message={friendlyError(error)}
          busy={busy}
          onRetry={onRetry}
        />
      ) : (
        <RegisterEmpty
          icon={FileQuestionMark}
          title={`${name} not found`}
          description={
            restorable
              ? "It may be in the Recycle bin, or the link is old."
              : "It was deleted, or the link is old."
          }
        >
          <Button variant="outline" onClick={onBack}>
            Back to {register}
          </Button>
        </RegisterEmpty>
      )}
    </WorkPage>
  );
}
