import { useRef, type ReactNode, type RefObject } from "react";
import { CalculatorSurface } from "./calculator-surface";
import { CloseButton } from "./icon-button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import "./calculator-dialog.css";

/** The shared calculator in a dialog that opens over
 * the current page, a bottom island on phone. */
export function CalculatorDialog({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus?: RefObject<HTMLButtonElement | null>;
}): ReactNode {
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="calculator-dialog"
        presentation="form"
        showCloseButton={false}
        initialFocus={title}
        finalFocus={returnFocus}
        // Keys typed while the title or Close has focus still reach the keypad.
        data-calculator-scope
      >
        <DialogHeader className="calculator-chrome calculator-header">
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="calculator-chrome-title"
          >
            Calculator
          </DialogTitle>
          <DialogClose render={<CloseButton />} />
        </DialogHeader>
        <CalculatorSurface />
      </DialogContent>
    </Dialog>
  );
}
