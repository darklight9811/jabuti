import { createFileRoute } from "@tanstack/react-router";
import { Notifications } from "@/features/notifications/ui/notifications-page";

export const Route = createFileRoute("/notifications/")({ component: Notifications });
