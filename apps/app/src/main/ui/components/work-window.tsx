import {
  useCallback,
  useContext,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import { useAddedRowMotion } from "@/ui/hooks/use-added-row-motion";
import { useFocusInvalid } from "@/ui/hooks/use-focus-invalid";
import { WorkPageElementRefContext } from "@/ui/lib/overlay-registry";
import { WorkLayerContext } from "@/ui/lib/work-layer-context";
import { cn } from "@/ui/lib/cn";
import { BackButton, CloseButton } from "./icon-button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import "@/ui/styles/masters.css";
import "./work-window.css";

/** `WorkPage` on a PC when the work is short. Pages never render it directly. */
export function WorkWindow({
  id,
  title,
  description,
  onBack,
  backDisabled = false,
  actions,
  actionsClassName,
  headingRef,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  onBack: () => void;
  backDisabled?: boolean;
  actions?: ReactNode;
  actionsClassName?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const { top, overWindow } = useContext(WorkLayerContext);
  const elementRef = useRef<HTMLElement | null>(null);
  const rowMotionRef = useAddedRowMotion<HTMLDivElement>();
  const popupRef = useCallback(
    (element: HTMLDivElement | null) => {
      const popup =
        element?.closest<HTMLDivElement>("[data-work-page]") ?? null;
      elementRef.current = popup;
      rowMotionRef.current = popup;
    },
    [rowMotionRef],
  );
  const focusInvalid = useFocusInvalid();
  // One window at a time: the one underneath steps aside and keeps its place.
  if (!top) return null;
  return (
    <WorkPageElementRefContext value={elementRef}>
      <Dialog
        instant
        open
        onOpenChange={(open) => {
          if (!open && !backDisabled) onBack();
        }}
      >
        <DialogContent
          presentation="form"
          className="master-dialog work-window"
          showCloseButton={false}
          // `WorkLayerStack` returns focus: a window can give way to another
          // window or to a page, and only the stack knows when work is over.
          finalFocus={false}
          data-work-page={id}
          aria-describedby={undefined}
        >
          <div ref={popupRef} className="contents">
            <div className="master-dialog-header">
              {overWindow && (
                <BackButton
                  label="Back"
                  onClick={onBack}
                  disabled={backDisabled}
                />
              )}
              <div className="work-window-heading">
                <DialogTitle ref={headingRef} title={title}>
                  {title}
                </DialogTitle>
                {description && (
                  <p className="work-window-description">{description}</p>
                )}
              </div>
              {!overWindow && (
                <CloseButton
                  className="master-dialog-close"
                  onClick={onBack}
                  disabled={backDisabled}
                />
              )}
            </div>
            <div
              className="master-dialog-body work-window-body"
              onSubmitCapture={focusInvalid}
            >
              {children}
            </div>
            {actions && (
              <div
                className={cn("master-dialog-footer", actionsClassName)}
                data-slot="work-page-actions"
              >
                {actions}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </WorkPageElementRefContext>
  );
}
