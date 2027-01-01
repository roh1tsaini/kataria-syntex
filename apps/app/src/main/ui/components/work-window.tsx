import {
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { useAddedRowMotion } from "@/ui/hooks/use-added-row-motion";
import { useFocusInvalid } from "@/ui/hooks/use-focus-invalid";
import { WorkPageElementRefContext } from "@/ui/lib/overlay-registry";
import { WorkLayerContext } from "@/ui/lib/work-layer-context";
import { useLayerHeading } from "@/ui/lib/layer-heading";
import { cn } from "@/ui/lib/cn";
import type { ViewSize } from "./work-page";
import {
  headingLabel,
  HeadingPlace,
  HeadingText,
  headingWords,
  type TitleNumber,
} from "./heading-text";
import { BackButton, CloseButton, ViewSizeButton } from "./icon-button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import "@/ui/styles/masters.css";
import "./record-view.css";
import "./work-window.css";

/** `WorkPage` on a PC when the work is short. Pages never render it directly. */
export function WorkWindow({
  id,
  title,
  number,
  name,
  description,
  onBack,
  backDisabled = false,
  actions,
  actionsClassName,
  danger,
  headingRef,
  size,
  children,
}: {
  id: string;
  title: string;
  number?: TitleNumber;
  name?: string;
  description?: string;
  onBack: () => void;
  backDisabled?: boolean;
  actions?: ReactNode;
  actionsClassName?: string;
  danger?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  size?: ViewSize;
  children: ReactNode;
}) {
  const { top, overWindow } = useContext(WorkLayerContext);
  const place = useLayerHeading(title, name ?? title);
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
  const sizeRef = useRef<HTMLButtonElement>(null);
  // One window at a time: the one underneath steps aside and comes back where it
  // was scrolled to.
  const scrolled = useRef(0);
  const bodyRef = useCallback((body: HTMLDivElement | null) => {
    if (body) body.scrollTop = scrolled.current;
  }, []);
  const [covered, setCovered] = useState(false);
  if (!top && !covered) setCovered(true);
  if (!top) return null;
  return (
    <WorkPageElementRefContext value={elementRef}>
      <Dialog
        handoff={covered || size?.changed ? "return" : "window"}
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
          initialFocus={size?.changed && !covered ? sizeRef : undefined}
          data-work-page={id}
          data-view-size={size ? "window" : undefined}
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
                <div className="work-window-title-line">
                  <HeadingPlace place={place} />
                  <DialogTitle
                    ref={headingRef}
                    title={headingWords(title, number)}
                    aria-label={headingLabel(title, name)}
                  >
                    <HeadingText title={title} number={number} />
                  </DialogTitle>
                </div>
                {description && (
                  <p className="work-window-description">{description}</p>
                )}
              </div>
              <div className="work-window-controls">
                {size && (
                  <ViewSizeButton
                    ref={sizeRef}
                    expanded={false}
                    onClick={size.toggle}
                  />
                )}
                {!overWindow && (
                  <CloseButton onClick={onBack} disabled={backDisabled} />
                )}
              </div>
            </div>
            <div
              ref={bodyRef}
              className="master-dialog-body work-window-body"
              onScroll={(event) => {
                scrolled.current = event.currentTarget.scrollTop;
              }}
              onSubmitCapture={focusInvalid}
            >
              {children}
            </div>
            {(actions || danger) && (
              <div
                className={cn("master-dialog-footer", actionsClassName)}
                data-slot="work-page-actions"
              >
                {danger && <div className="record-danger-window">{danger}</div>}
                {actions}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </WorkPageElementRefContext>
  );
}
