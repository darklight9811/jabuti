import { createFileRoute } from "@tanstack/react-router";
import { NewRun } from "@/features/training/ui/new-run-page";

export const Route = createFileRoute("/training/new")({ component: NewRun });
