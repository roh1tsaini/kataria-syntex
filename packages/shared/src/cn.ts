import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * `twMerge` already keeps an LRU cache of 500 parsed inputs, so a second cache
 * in front of it would only add a lookup: the register rows that re-render on
 * every scroll frame hit that cache, not the class parser.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
