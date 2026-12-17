import { useMutation } from "@tanstack/react-query";
import { measureRatios } from "./query";

export const useRatios = (mixture: string) => useMutation(measureRatios(mixture)());
