import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names and lets a later Tailwind utility override an earlier one (shadcn/ui style). */
export function cn(...inputs: readonly ClassValue[]): string {
  return twMerge(clsx(inputs));
}
