import { useRef, useState } from "react";

/** Text/checkbox fields as one state object: `<input {...f.bind("n")} />`, `<input type="checkbox" {...f.check("x")} />`. */
export function useFields<T extends Record<string, string | boolean>>(init: T) {
  const [v, set] = useState(init);
  return {
    v,
    set,
    bind: (k: keyof T & string) => ({ value: v[k] as string, onChange: (e: { target: { value: string } }) => set((p) => ({ ...p, [k]: e.target.value })) }),
    check: (k: keyof T & string) => ({ checked: v[k] as boolean, onChange: (e: { target: { checked: boolean } }) => set((p) => ({ ...p, [k]: e.target.checked })) }),
    num: (k: keyof T & string) => +(v[k] as string),
  };
}

/** The latest value of something, readable from a callback that was created earlier (for mutations whose url depends on form state). */
export const useLatest = <T>(value: T) => {
  const r = useRef(value);
  r.current = value;
  return r;
};
