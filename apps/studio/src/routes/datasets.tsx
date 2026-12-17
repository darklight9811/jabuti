import { createFileRoute } from "@tanstack/react-router";
import { ImportPage } from "@/features/datasets/ui/import-page";

export const Route = createFileRoute("/datasets")({ component: ImportPage });
