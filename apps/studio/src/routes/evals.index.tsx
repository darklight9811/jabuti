import { createFileRoute } from "@tanstack/react-router";
import { Evaluation } from "@/features/evals/ui/evals-page";

export const Route = createFileRoute("/evals/")({ component: Evaluation });
