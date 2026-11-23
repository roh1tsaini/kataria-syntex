import { useLocation, useSearchParams } from "react-router-dom";

export type RegisterView = "list" | "board";

export function useRegisterView(defaultView: RegisterView = "list") {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requested = params.get("view");
  const view: RegisterView =
    requested === "board" || requested === "list" ? requested : defaultView;
  const setView = (nextView: RegisterView) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (nextView === defaultView) next.delete("view");
        else next.set("view", nextView);
        return next;
      },
      { replace: true, state: location.state, preventScrollReset: true },
    );
  };
  return { view, setView };
}
