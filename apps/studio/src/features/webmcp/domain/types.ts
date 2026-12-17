export type Json = Record<string, unknown>;
export type Prop = { type: string; description: string; enum?: string[]; items?: unknown };
export const s = (description: string): Prop => ({ type: "string", description });
export const n = (description: string): Prop => ({ type: "number", description });
export const b = (description: string): Prop => ({ type: "boolean", description });
export const o = (description: string): Prop => ({ type: "object", description });
export const e = (description: string, values: string[]): Prop => ({ type: "string", description, enum: values });
export const a = (description: string, item: unknown = { type: "string" }): Prop => ({ type: "array", description, items: item });

export type Tool = { name: string; description: string; props?: Record<string, Prop>; required?: string[]; run: (x: any, nav: (to: string) => void) => unknown; read?: boolean; risky?: boolean };
