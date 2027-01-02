import { useState } from "react";

/**
 * The saved record a form was filled from. The list may hold an older one than
 * the server, and another person may save while the form is open. An untouched
 * form starts again from the newer record. Once something was typed it keeps
 * the one it was opened with, so the server refuses the save instead of writing
 * over what the other person changed.
 *
 * Key the form by the revision, and report `setTouched` from inside it.
 */
export function useOpenedRecord<T extends { revision: number }>(
  latest: T | null,
) {
  const [opened, setOpened] = useState(latest);
  const [touched, setTouched] = useState(false);
  if (latest && opened && latest.revision > opened.revision && !touched)
    setOpened(latest);
  return { opened, setTouched };
}
