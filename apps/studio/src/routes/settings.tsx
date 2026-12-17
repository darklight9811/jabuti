import { createFileRoute } from "@tanstack/react-router";
import { Settings } from "@/features/settings/ui/settings-page";

export const Route = createFileRoute("/settings")({ component: Settings });
