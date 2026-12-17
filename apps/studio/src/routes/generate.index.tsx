import { createFileRoute } from "@tanstack/react-router";
import { GeneratePage } from "@/features/generate/ui/generate-page";

export const Route = createFileRoute("/generate/")({ component: GeneratePage });
