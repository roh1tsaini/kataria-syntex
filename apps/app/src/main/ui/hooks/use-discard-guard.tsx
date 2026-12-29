import { useCallback, useContext, useEffect, useRef } from "react";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  useOverlayOwner,
  WorkPageElementRefContext,
} from "@/ui/lib/overlay-registry";
import {
  clearWorkTabDirty,
  setWorkTabDirty,
  WorkTabIdContext,
} from "@/ui/lib/tab-work-state";
import { retainDiscardTrap } from "@/ui/lib/save-guard";
import { retainUpdateHold } from "@/ui/lib/update-hold";

/**
 * Back from a form with unsaved changes asks before throwing them away.
 * Render `dialog` inside the page; wire `requestBack` to its Back action.
 * Browser and Android Back arm the same question through the history trap,
 * so the gesture cannot discard the draft behind the dialog's back.
 *
 * `onStepBack` handles Back that only steps back inside the form (such as
 * leaving a review step): returning true means the step happened, so no
 * discard question is asked and the form stays open.
 *
 * `askOnBrowserBack: false` suits a form whose draft lives in a parent that
 * stays mounted when the page pops (the staff editor): browser Back then
 * steps back with the draft intact instead of asking. The page's own Back
 * button still asks through `requestBack`.
 */
export function useDiscardGuard(
  dirty: boolean,
  onBack: () => void,
  onStepBack?: () => boolean,
  options?: { askOnBrowserBack?: boolean },
) {
  const askOnBrowserBack = options?.askOnBrowserBack ?? true;
  const { confirm, dialog } = useConfirm();
  const asking = useRef(false);
  const owner = useOverlayOwner();
  const tabId = useContext(WorkTabIdContext);
  const pageRef = useContext(WorkPageElementRefContext);
  // Callers call this hook in the component that renders their WorkPage, so
  // the hook sits above the page it guards and the context above reads null.
  // The dialog renders inside the page, so its hidden marker names the page
  // element (or, with no WorkPage ancestor, the marker's own surroundings)
  // for the history trap's visibility check.
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const stepBackRef = useRef(onStepBack);
  stepBackRef.current = onStepBack;

  const confirmDiscard = useCallback((): Promise<boolean> => {
    if (asking.current) return Promise.resolve(false);
    asking.current = true;
    return confirm({
      title: "Discard unsaved changes?",
      description: "The changes on this page are not saved yet.",
      confirmLabel: "Discard",
      destructive: true,
    }).then((discard) => {
      asking.current = false;
      return discard;
    });
  }, [confirm]);

  const confirmLeave = useCallback(
    (leave: () => void) => {
      if (!dirty) {
        leave();
        return;
      }
      void confirmDiscard().then((discard) => {
        if (discard) leave();
      });
    },
    [confirmDiscard, dirty],
  );

  const requestBack = useCallback(() => {
    if (stepBackRef.current?.()) return;
    confirmLeave(() => onBackRef.current());
  }, [confirmLeave]);

  useEffect(() => {
    if (!dirty || !askOnBrowserBack) return;
    return retainDiscardTrap(
      owner,
      () => {
        if (stepBackRef.current?.()) return Promise.resolve(false);
        return confirmDiscard();
      },
      pageRef?.current ??
        markerRef.current?.closest<HTMLElement>("[data-work-page]") ??
        markerRef.current,
    );
  }, [askOnBrowserBack, confirmDiscard, dirty, owner, pageRef]);

  useEffect(() => {
    if (dirty) return retainUpdateHold(owner);
  }, [dirty, owner]);

  // Activity hides a tab by destroying its effects but keeping the DOM
  // connected. Keep the dirty claim outside that lifecycle so a hidden tab
  // can still be protected before it is closed or the workspace is reset.
  useEffect(() => {
    if (!tabId) return;
    const marker = markerRef.current;
    if (!marker) return;
    setWorkTabDirty(tabId, owner, marker, dirty);
    return () => {
      if (!marker.isConnected) clearWorkTabDirty(tabId, owner);
    };
  }, [dirty, owner, tabId]);

  return {
    requestBack,
    confirmLeave,
    dialog: (
      <>
        <span
          ref={markerRef}
          data-discard-guard-marker=""
          style={{ display: "none" }}
        />
        {dialog}
      </>
    ),
  };
}
