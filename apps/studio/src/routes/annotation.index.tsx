import { createFileRoute } from "@tanstack/react-router";
import { Annotation } from "@/features/annotation/ui/annotation-page";

export const Route = createFileRoute("/annotation/")({ component: Annotation });
