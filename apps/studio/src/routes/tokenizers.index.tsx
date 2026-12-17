import { createFileRoute } from "@tanstack/react-router";
import { Tokenizers } from "@/features/tokenizers/ui/tokenizers-page";

export const Route = createFileRoute("/tokenizers/")({ component: Tokenizers });
