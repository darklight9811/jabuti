import { Badge } from "@/shared/ui/badge";

/** Marks a dataset that came from Hugging Face, copied here or (`kind` huggingface) read while training. */
export const HfMark = ({ kind, origin }: { kind: string; origin?: string | null }) =>
  origin?.startsWith("huggingface:") ? (
    <Badge variant="outline" className="ml-2">
      🤗 Hugging Face{kind === "huggingface" ? " · streamed" : ""}
    </Badge>
  ) : null;
