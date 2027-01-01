import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toastError } from "@kataria-syntex/app-core/toast";
import { copyText } from "@/lib/platform";
import { Button } from "@/ui/components/ui/button";

/** How long the button says "Copied", so it never speaks for an older copy. */
const COPIED_MS = 2000;

/** Copies one value. `what` names it, for example "code". */
export function CopyButton({
  text,
  what,
  size,
}: {
  text: string;
  what: string;
  size?: "sm";
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await copyText(text);
      setCopied(true);
    } catch {
      toastError(`Could not copy the ${what}`);
    }
  };
  return (
    <Button
      variant="outline"
      size={size}
      aria-label={copied ? "Copied" : `Copy ${what}`}
      onClick={() => void copy()}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}
