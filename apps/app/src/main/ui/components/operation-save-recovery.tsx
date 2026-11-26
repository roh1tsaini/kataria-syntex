import type { useOperationSave } from "@/ui/hooks/use-operation-save";
import { Button } from "./ui/button";

export function OperationSaveRecovery({
  busy,
  recovery,
  check,
  retry,
}: ReturnType<typeof useOperationSave>) {
  if (!recovery) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={check}
        disabled={busy !== null}
      >
        {busy === "check" ? "Checking…" : "Check save status"}
      </Button>
      {!recovery.retryBlocked && (
        <Button type="button" onClick={retry} disabled={busy !== null}>
          {busy === "write" ? "Retrying…" : "Retry original save"}
        </Button>
      )}
    </>
  );
}
