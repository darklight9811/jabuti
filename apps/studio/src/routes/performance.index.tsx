import { createFileRoute } from "@tanstack/react-router";
import { Performance } from "@/features/performance/ui/performance-page";

export const Route = createFileRoute("/performance/")({ component: Performance });
