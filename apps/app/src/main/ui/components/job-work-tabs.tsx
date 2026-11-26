import { Link } from "react-router-dom";
import { prefetchRoute } from "@/ui/App";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

const tabs = [
  { label: "Sends", path: "/job-work" },
  { label: "Receives", path: "/job-work/receives" },
  { label: "Colour program", path: "/job-work/colour-program" },
  { label: "Job hisab", path: "/job-work/hisab" },
] as const;

type JobWorkTab = (typeof tabs)[number]["label"];

/** Job work registers use the shared section chips, like the Masters lists. */
export function JobWorkTabs({ active }: { active: JobWorkTab }) {
  return (
    <nav aria-label="Job work registers" className="section-chips">
      {tabs.map(({ label, path }) => (
        <Link
          key={path}
          to={path}
          className="section-chip"
          aria-current={active === label ? "page" : undefined}
          onPointerEnter={() => prefetchRoute(path)}
          onFocus={() => prefetchRoute(path)}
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
