import { createFileRoute } from "@tanstack/react-router";
import { Onboarding } from "@/features/onboarding/ui/onboarding";

export const Route = createFileRoute("/onboarding")({ component: Onboarding });
