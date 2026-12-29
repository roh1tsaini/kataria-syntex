import {
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { dropKeptView, keptView, noteView } from "@/lib/restart-views";
import { WorkTabIdContext } from "@/ui/lib/tab-work-state";

/**
 * `useState` for what a page is showing (its search, filters and sort), which
 * survives an update restart. `name` starts with the page's own address, such
 * as "/orders:search".
 */
export function useRestartState<T>(
  name: `/${string}:${string}`,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const tabId = useContext(WorkTabIdContext);
  const [value, setValue] = useState<T>(() => keptView(tabId, name, initial));
  useEffect(() => {
    dropKeptView(tabId, name);
    noteView(tabId, name, value);
  }, [tabId, name, value]);
  return [value, setValue];
}
