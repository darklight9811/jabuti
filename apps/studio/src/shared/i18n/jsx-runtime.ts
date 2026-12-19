import { jsx as base, jsxs as baseStatic } from "react/jsx-runtime";
import { props } from "./props.ts";

export { Fragment } from "react/jsx-runtime";
export type { JSX } from "react/jsx-runtime";
export const jsx = (type: any, p: any, key?: string) => base(type, props(type, p, false), key);
export const jsxs = (type: any, p: any, key?: string) => baseStatic(type, props(type, p, true), key);
