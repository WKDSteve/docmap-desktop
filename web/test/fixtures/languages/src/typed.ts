import { double } from "./plain";

/** Adds up. */
export function total(values: number[]): number {
  let sum = 0;
  for (const value of values) sum += double(value);
  return sum;
}
