import { toast } from "@/ui/components/toast";

/** One notification slot for form validation, so repeated attempts update the
 *  same notice instead of stacking copies, and a good one takes it away. */
const FORM_ERROR_TOAST_ID = "form-validation";

type FormErrorSource =
  | Record<string, string | null | undefined>
  | readonly (string | null | undefined)[]
  | string
  | null
  | undefined;

/** Show the first validation message as an error notification. Returns true
 *  when a message was shown. */
export function notifyFormErrors(source: FormErrorSource): boolean {
  const raw =
    typeof source === "string"
      ? [source]
      : Array.isArray(source)
        ? source
        : source
          ? Object.values(source)
          : [];
  const messages = [
    ...new Set(
      raw
        .map((message) => (typeof message === "string" ? message.trim() : ""))
        .filter(Boolean),
    ),
  ];
  if (messages.length === 0) {
    // What the last attempt found is fixed.
    toast.dismiss(FORM_ERROR_TOAST_ID);
    return false;
  }
  const [first, ...rest] = messages;
  toast.error(first, {
    id: FORM_ERROR_TOAST_ID,
    // The fields themselves are marked, so the rest is a count, not a list.
    ...(rest.length ? { description: `${rest.length} more to fix.` } : {}),
  });
  return true;
}
