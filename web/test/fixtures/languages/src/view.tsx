import { total } from "./typed";

/** A sum with a 𝄞 in front. */
export const Sum = ({ values }: { values: number[] }) => {
  return <b title="𝄞">{values.length > 0 ? total(values) : "ü"}</b>;
};
