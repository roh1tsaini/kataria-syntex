import { useEffect, useState } from "react";
import { dayPart, weekday } from "@kataria-syntex/app-core/day-part";
import { fmtDay, fmtTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";

import "./home-greeting.css";

const MINUTE_MS = 60_000;

/** Now, kept to the minute. A hidden page runs no clock and is right again the
 *  moment it is seen. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number | undefined;
    const tick = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      setNow(new Date());
      timer = window.setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

/** The greeting over the Home board: plain type, the name in the app's accent. */
export function HomeGreeting() {
  const now = useMinute();
  const user = useAuth((state) => state.user);
  // Someone with no access yet is welcomed by name in the page itself.
  if (!user || !ACCESS_AREAS.some((area) => canView(user, area))) return null;
  const at = now.toISOString();
  return (
    <div className="home-greeting">
      <p className="home-greeting-words">
        Good {dayPart(now)},{" "}
        <span className="home-greeting-name">{user.name}</span>
      </p>
      <time className="home-greeting-time" dateTime={at}>
        {weekday(now)}, {fmtDay(now)} · {fmtTime(at)}
      </time>
    </div>
  );
}
