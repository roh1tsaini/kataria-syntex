import { Link } from "react-router-dom";
import {
  cancelRouteDataPrefetch,
  prefetchRoute,
  prefetchRouteDataSoon,
} from "@/ui/App";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

const tabs = [
  { label: "Sent", path: "/job-work" },
  { label: "Received", path: "/job-work/received" },
  { label: "Color program", path: "/job-work/color-program" },
  { label: "Reconciliation", path: "/job-work/reconciliation" },
] as const;

type JobWorkTab = (typeof tabs)[number]["label"];

/** Job work registers use the shared section chips, like the Masters lists. */
export function JobWorkTabs({ active }: { active: JobWorkTab }) {
  const chipsRef = useSectionChipsScroll(active);
  return (
    <nav
      ref={chipsRef}
      aria-label="Job work registers"
      className="section-chips"
    >
      {tabs.map(({ label, path }) => (
        <Link
          key={path}
          to={path}
          className="section-chip"
          aria-current={active === label ? "page" : undefined}
          onPointerEnter={() => {
            prefetchRoute(path);
            prefetchRouteDataSoon(path);
          }}
          onPointerLeave={() => cancelRouteDataPrefetch(path)}
          onFocus={() => {
            prefetchRoute(path);
            prefetchRouteDataSoon(path);
          }}
          onBlur={() => cancelRouteDataPrefetch(path)}
          onClick={(event) => {
            if (active === label || blockWorkNavigation())
              event.preventDefault();
          }}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
