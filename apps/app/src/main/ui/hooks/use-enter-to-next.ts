import { useEffect, useRef, type RefObject } from "react";

const FORM_CONTROL_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"])',
  "textarea",
  "select",
  '[data-slot="select-trigger"]',
  '[role="combobox"]',
].join(", ");

const NON_ADVANCING_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "hidden",
  "file",
]);

function isVisibleFocusableControl(
  element: HTMLElement,
  form: HTMLFormElement,
): boolean {
  if (element.closest("form") !== form) return false;
  if (element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  if (element.matches(':disabled, [aria-disabled="true"]')) return false;
  if (element.closest("fieldset:disabled")) return false;
  if (element.tabIndex < 0) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return element.getClientRects().length > 0;
}

/**
 * Moves focus to the next visible enabled control in DOM order when pressing
 * Enter in a single-line input, submits on Ctrl/Cmd+Enter or from the last
 * control, and preserves native Enter behavior for textareas, open popups,
 * buttons, and active IME composition.
 *
 * Listens on the document rather than on the form element, so the form stays
 * a plain container for accessibility checks and the listener follows the
 * form even when it mounts after this hook.
 *
 * `onLast` answers a plain Enter in the last control instead of the submit,
 * such as by adding a row. It returns false to let the form submit.
 */
export function useEnterToNext(
  formRef: RefObject<HTMLFormElement | null>,
  onLast?: () => boolean,
) {
  const lastRef = useRef(onLast);
  useEffect(() => {
    lastRef.current = onLast;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Enter") return;

      const form = formRef.current;
      const target = event.target;
      if (!form || !(target instanceof HTMLElement)) return;

      if (event.ctrlKey || event.metaKey) {
        if (
          form.closest("[hidden], [inert]") ||
          form.getClientRects().length === 0
        ) {
          return;
        }
        const inForm = target.closest("form") === form;
        const submitControl = target.closest(
          'button[type="submit"][form], input[type="submit"][form]',
        );
        const isLinkedSubmit =
          (submitControl instanceof HTMLButtonElement ||
            submitControl instanceof HTMLInputElement) &&
          (submitControl.form === form ||
            (!submitControl.closest("form") &&
              Boolean(form.id) &&
              submitControl.getAttribute("form") === form.id));
        const workPage = form.closest("[data-work-page]");
        const heading = target.closest(".work-page-heading h1");
        const isWorkPageHeading =
          Boolean(workPage) &&
          Boolean(heading) &&
          heading?.closest("[data-work-page]") === workPage;
        if (!inForm && !isLinkedSubmit && !isWorkPageHeading) return;
        if (isLinkedSubmit && submitControl.disabled) return;
        event.preventDefault();
        if (isLinkedSubmit) form.requestSubmit(submitControl);
        else form.requestSubmit();
        return;
      }

      // Nested modal or sheet forms stay isolated inside their own form element.
      if (target.closest("form") !== form) return;

      if (event.altKey || event.shiftKey) return;

      if (target instanceof HTMLTextAreaElement) return;
      if (target.closest('button, [role="button"]')) return;
      if (
        target.getAttribute("aria-expanded") === "true" ||
        target.closest('[role="listbox"], [role="menu"]')
      ) {
        return;
      }

      if (
        !(target instanceof HTMLInputElement) ||
        NON_ADVANCING_INPUT_TYPES.has(target.type)
      ) {
        return;
      }

      const controls: HTMLElement[] = [];
      for (const node of form.querySelectorAll(FORM_CONTROL_SELECTOR)) {
        if (
          node instanceof HTMLElement &&
          isVisibleFocusableControl(node, form)
        ) {
          controls.push(node);
        }
      }

      const index = controls.indexOf(target);
      if (index === -1) return;

      event.preventDefault();
      const nextControl = controls[index + 1];
      if (!nextControl) {
        if (!lastRef.current?.()) form.requestSubmit();
        return;
      }

      nextControl.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [formRef]);
}
