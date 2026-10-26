import type { Transition } from "motion/react";

export const EASE_OUT: readonly [number, number, number, number] = [
  0.16, 1, 0.3, 1,
];
export const MORPH: Transition = { type: "spring", bounce: 0, duration: 0.38 };
export const MORPH_EXIT: Transition = {
  type: "spring",
  bounce: 0,
  duration: 0.3,
};
