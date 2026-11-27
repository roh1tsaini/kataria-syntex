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
 * created it, and a work tab renders its page from its own remembered
 * address, which catches up with the browser a moment later. Either way a
 * quick follow-up (opening Send right after switching to Board, or a save
 * closing its page after an await) could undo the newer change. This starts
 * from the browser's address when it shows this page, and otherwise from the
 * newest address this page rendered.
 */
export function useLiveSearchParams(): [
  URLSearchParams,
  (next: NextParams, options?: NavigateOptions) => void,
] {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const latest = useRef({
    pathname: location.pathname,
    search: location.search,
  });
  useLayoutEffect(() => {
    latest.current = { pathname: location.pathname, search: location.search };
  }, [location.pathname, location.search]);

  const setParams = useCallback(
    (next: NextParams, options?: NavigateOptions) => {
      const { pathname, search: rendered } = latest.current;
      const onScreen =
        typeof window !== "undefined" && window.location.pathname === pathname;
      const base = onScreen ? window.location.search : rendered;
      const value = createSearchParams(
        typeof next === "function" ? next(new URLSearchParams(base)) : next,
      );
      const search = `?${value.toString()}`;
      latest.current = { pathname, search };
      navigate(search, options);
    },
    [navigate],
  );
  return [params, setParams];
}
