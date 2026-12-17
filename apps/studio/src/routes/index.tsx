import { createFileRoute } from "@tanstack/react-router";
import { Home } from "@/features/home/ui/home-page";

export const Route = createFileRoute("/")({ component: Home });
