import type { SVGProps } from "react";

/** India's flag: three equal bands, and the 24-spoke wheel in the middle one. */
export function IndiaFlagIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 16" className="india-flag" aria-hidden {...props}>
      <path fill="var(--flag-saffron)" d="M0 0h24v5.34H0z" />
      <path fill="var(--flag-white)" d="M0 5.33h24v5.34H0z" />
      <path fill="var(--flag-green)" d="M0 10.66h24V16H0z" />
      <g fill="none" stroke="var(--flag-navy)">
        <circle cx="12" cy="8" r="2.1" strokeWidth="0.5" />
        <path
          strokeWidth="0.16"
          d="M12 8L14.00 8.00M12 8L13.93 8.52M12 8L13.73 9.00M12 8L13.41 9.41M12 8L13.00 9.73M12 8L12.52 9.93M12 8L12.00 10.00M12 8L11.48 9.93M12 8L11.00 9.73M12 8L10.59 9.41M12 8L10.27 9.00M12 8L10.07 8.52M12 8L10.00 8.00M12 8L10.07 7.48M12 8L10.27 7.00M12 8L10.59 6.59M12 8L11.00 6.27M12 8L11.48 6.07M12 8L12.00 6.00M12 8L12.52 6.07M12 8L13.00 6.27M12 8L13.41 6.59M12 8L13.73 7.00M12 8L13.93 7.48"
        />
      </g>
      <circle cx="12" cy="8" r="0.5" fill="var(--flag-navy)" />
    </svg>
  );
}
