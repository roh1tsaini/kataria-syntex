import { useId, useRef, useState, type ComponentProps } from "react";
import { ScanLine } from "lucide-react";
import { useCameraAvailable } from "@/ui/hooks/use-camera-available";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { FieldDescription } from "@/ui/components/ui/field";
import { toast } from "@/ui/components/toast";
import { cn } from "@/ui/lib/cn";
import type { FittedWeight, WeightUnit } from "@/ui/lib/weight-scan";
import "./weight-input.css";

type ScanDialog = typeof import("./weight-scan-dialog").WeightScanDialog;

// The scanner and its reader load only when staff first ask for them.
let scanDialog: Promise<ScanDialog> | null = null;
function loadScanDialog(): Promise<ScanDialog> {
  scanDialog ??= import("./weight-scan-dialog").then(
    (module) => module.WeightScanDialog,
    (error: unknown) => {
      scanDialog = null;
      throw error;
    },
  );
  return scanDialog;
}

/**
 * The one input for every weight staff can put on a scale. Typing works as in
 * any field; where a camera exists, a small Scan action reads the scale's
 * display and only fills the field. Rules: spec.md "Weight scanning".
 */
export function WeightInput({
  label,
  value,
  onChange,
  unit = "kg",
  showUnit = false,
  readOnly,
  disabled,
  className,
  "aria-describedby": describedBy,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  /** The field's visible label, named in the scan action and screen. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: WeightUnit;
  /** Show the unit inside the field when the label does not already say it. */
  showUnit?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const noteId = useId();
  const scanForId = useId();
  const cameraAvailable = useCameraAvailable();
  const [scanner, setScanner] = useState<{ Dialog: ScanDialog } | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ value: string; problem: string } | null>(
    null,
  );
  const activeNote = note && note.value === value ? note.problem : null;
  const canScan = cameraAvailable && !readOnly && !disabled;

  const startScan = () => {
    loadScanDialog().then(
      (component) => {
        setScanner({ Dialog: component });
        setOpen(true);
      },
      () =>
        toast.error("Couldn’t open the scanner", {
          description:
            "Check the connection and try again, or type the weight.",
        }),
    );
  };

  const use = (weight: FittedWeight) => {
    onChange(weight.value);
    setNote(
      weight.problem ? { value: weight.value, problem: weight.problem } : null,
    );
  };

  return (
    <>
      <InputGroup>
        <InputGroupInput
          ref={inputRef}
          value={value}
          readOnly={readOnly}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          inputMode="decimal"
          enterKeyHint="next"
          autoComplete="off"
          className={cn("h-full tabular-nums", className)}
          aria-describedby={
            [describedBy, activeNote ? noteId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          {...props}
        />
        {showUnit && (
          <InputGroupAddon align="inline-end" className="text-xs">
            {unit}
          </InputGroupAddon>
        )}
        {canScan && (
          <InputGroupButton
            size="sm"
            className="order-last"
            aria-label="Scan from scale"
            aria-describedby={scanForId}
            onPointerEnter={() => void loadScanDialog().catch(() => {})}
            onFocus={() => void loadScanDialog().catch(() => {})}
            onClick={startScan}
          >
            <ScanLine aria-hidden />
            Scan
            <span id={scanForId} hidden>
              For {label}
            </span>
          </InputGroupButton>
        )}
      </InputGroup>
      {activeNote && (
        <FieldDescription id={noteId} className="weight-scan-note">
          {activeNote}
        </FieldDescription>
      )}
      {scanner && (
        <scanner.Dialog
          open={open}
          onOpenChange={setOpen}
          fieldLabel={label}
          unit={unit}
          onUse={use}
          returnFocus={inputRef}
        />
      )}
    </>
  );
}
