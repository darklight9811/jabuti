import { createFileRoute } from "@tanstack/react-router";
import { Services } from "@/features/services/ui/services-page";

export const Route = createFileRoute("/services/")({ component: Services });
