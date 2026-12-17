import { createFileRoute } from "@tanstack/react-router";
import { EntriesPage } from "@/features/datasets/ui/entries-page";

export const Route = createFileRoute("/entries/")({ component: EntriesPage });
