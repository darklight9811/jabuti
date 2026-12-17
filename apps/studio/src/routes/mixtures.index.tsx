import { createFileRoute } from "@tanstack/react-router";
import { MixturesPage } from "@/features/mixtures/ui/mixtures-page";

export const Route = createFileRoute("/mixtures/")({ component: MixturesPage });
