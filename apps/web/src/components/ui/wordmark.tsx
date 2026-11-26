/**
 * Kataria Syntex wordmark: Manrope outlines with the Open K, where a narrow
 * opening separates the K's stem from its diagonals. Outlines keep that
 * opening exact from the 15px header mark to a printed visiting card, and the
 * single `currentColor` fill works on paper, reversed on ink and in one ink.
 *
 * Letterforms and their x offsets come from the picked `Open K` direction in
 * design-compare/brand-identity-compare.html; change the logo there first.
 */

const glyphs = {
  A: "M2.778 100 33.819 0H60.186L91.227 100H72.882L44.977 11.042H48.634L21.123 100ZM20.741 78.739V62.106H73.38V78.739Z",
  E: "M9.722 100V0H74.653V16.655H27.523V39.699H66.32V56.354H27.523V83.345H74.653V100Z",
  I: "M11.111 100V0H28.912V100Z",
  K: "M9.722 0H27.523V100H9.722ZM34 48L66.528 0H88.334L49 49.18L91.123 100H68.553L34 57.3Z",
  N: "M9.722 100V0H27.778L72.697 68.576V0H90.753V100H72.697L27.778 31.413V100Z",
  R: "M9.722 100V0H51.493Q52.951 0 55.339 0.104Q57.726 0.208 59.665 0.556Q68.478 1.921 74.173 6.403Q79.867 10.885 82.59 17.679Q85.313 24.473 85.313 32.801Q85.313 45.214 79.097 54.066Q72.882 62.917 59.826 65.012L52.095 65.602H27.523V100ZM66.632 100 46.91 59.306 65.151 55.556 86.817 100ZM27.523 48.947H50.729Q52.164 48.947 53.892 48.808Q55.619 48.669 57.095 48.264Q61.076 47.216 63.313 44.667Q65.55 42.118 66.45 38.935Q67.349 35.752 67.349 32.801Q67.349 29.85 66.45 26.667Q65.55 23.484 63.313 20.935Q61.076 18.386 57.095 17.338Q55.619 16.927 53.892 16.791Q52.164 16.655 50.729 16.655H27.523Z",
  S: "M47.118 102.083Q36.088 102.083 27.234 98.212Q18.38 94.34 12.685 87.121Q6.991 79.902 5.44 69.919L24.005 67.153Q26.14 75.903 32.859 80.665Q39.578 85.428 48.264 85.428Q53.258 85.428 57.812 83.86Q62.367 82.291 65.246 79.262Q68.125 76.233 68.125 71.852Q68.125 70.029 67.555 68.44Q66.985 66.852 65.79 65.53Q64.595 64.207 62.584 63.085Q60.573 61.962 57.697 61.077L31.806 53.449Q28.681 52.552 24.821 50.961Q20.961 49.369 17.442 46.516Q13.924 43.663 11.626 39.077Q9.329 34.491 9.329 27.604Q9.329 17.737 14.32 11.131Q19.311 4.525 27.691 1.253Q36.071 -2.02 46.296 -1.956Q56.597 -1.829 64.693 1.591Q72.79 5.012 78.232 11.51Q83.675 18.009 86.007 27.338L66.805 30.613Q65.706 25.55 62.621 22.034Q59.537 18.519 55.2 16.673Q50.862 14.827 46.042 14.699Q41.314 14.572 37.222 16.039Q33.131 17.506 30.593 20.243Q28.056 22.98 28.056 26.701Q28.056 30.191 30.171 32.367Q32.286 34.543 35.475 35.854Q38.663 37.164 41.945 38.032L59.583 42.882Q63.368 43.9 68.015 45.584Q72.662 47.268 76.95 50.269Q81.239 53.27 84.022 58.168Q86.806 63.067 86.806 70.579Q86.806 78.501 83.516 84.442Q80.226 90.382 74.624 94.285Q69.022 98.189 61.901 100.136Q54.78 102.083 47.118 102.083Z",
  T: "M33.345 100V16.655H1.389V0H83.102V16.655H51.146V100Z",
  X: "M1.389 100 35.127 49.433 2.35 0H24.19L46.215 34.271L67.998 0H89.966L57.188 49.433L90.799 100H68.958L46.215 64.607L23.357 100Z",
  Y: "M34.086 100V59.155L0 0H20.799L43.114 38.738L65.417 0H86.216L52.141 59.155V100Z",
} as const;

type Glyph = readonly [letter: keyof typeof glyphs, x: number];

/** KATARIA SYNTEX, letter by letter with the wordmark's own spacing. */
const lettering: readonly Glyph[] = [
  ["K", 0],
  ["A", 92.111],
  ["T", 182.139],
  ["A", 263.653],
  ["R", 357.681],
  ["I", 451.042],
  ["A", 492.042],
  ["S", 615.069],
  ["Y", 705.292],
  ["N", 790.542],
  ["T", 891.028],
  ["E", 973.542],
  ["X", 1055.139],
];

type WordmarkProps = {
  className?: string;
  /** Accessible name. Omit where a parent already names the link or heading. */
  label?: string;
};

/**
 * Set the height or width with `className`; the outline keeps its own
 * proportions and colour (`text-ink`, `text-on-dark` or `currentColor`).
 */
export function Wordmark({ className, label }: WordmarkProps) {
  return (
    <svg
      viewBox="-2 -8 1152.361 118"
      className={className}
      fill="currentColor"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {lettering.map(([letter, x]) => (
        <path
          key={`${letter}-${x}`}
          d={glyphs[letter]}
          transform={`translate(${x} 0)`}
        />
      ))}
    </svg>
  );
}
