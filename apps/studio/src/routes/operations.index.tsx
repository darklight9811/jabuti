import { createFileRoute } from "@tanstack/react-router";
import { Operations } from "@/features/operations/ui/operations-page";

export const Route = createFileRoute("/operations/")({ component: Operations });
