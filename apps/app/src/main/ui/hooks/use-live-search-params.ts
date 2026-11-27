import { useCallback, useLayoutEffect, useRef } from "react";
import {
  createSearchParams,
  useLocation,
  useNavigate,
  useSearchParams,
  type NavigateOptions,
  type URLSearchParamsInit,
} from "react-router-dom";

type NextParams =
  URLSearchParamsInit | ((current: URLSearchParams) => URLSearchParamsInit);

/**
 * `useSearchParams` whose updater always starts from the latest address.
 *
 * React Router hands a function updater the parameters from the render that
 * created it, so a handler that finishes after an await (a save closing its
 * page, say) could quietly undo a change made meanwhile, such as switching
 * to the Board view. This tracks the newest search string instead.
 */
export function useLiveSearchParams(): [
  URLSearchParams,
  (next: NextParams, options?: NavigateOptions) => void,
] {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const latest = useRef(location.search);
  useLayoutEffect(() => {
    latest.current = location.search;
  }, [location.search]);

  const setParams = useCallback(
    (next: NextParams, options?: NavigateOptions) => {
      const value = createSearchParams(
        typeof next === "function"
          ? next(new URLSearchParams(latest.current))
          : next,
      );
      const search = `?${value.toString()}`;
      latest.current = search;
      navigate(search, options);
    },
    [navigate],
  );
  return [params, setParams];
}
