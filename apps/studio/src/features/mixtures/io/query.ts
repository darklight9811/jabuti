import { act } from "@/shared/lib/query";
import { Ratios } from "../domain/schemas";

/** The language ratios a mixture really produces (a read, but run on demand). */
export const measureRatios = (mixture: string) => act(Ratios, "GET", () => `ratios?mixture=${encodeURIComponent(mixture)}`);
