import { useMutation } from "@tanstack/react-query";
import { generateAll } from "../app/generate";
import type { Res } from "../domain/schemas";

export const useGenerate = (onDone: (results: Res[]) => void) => useMutation({ mutationFn: generateAll, onSuccess: onDone });
