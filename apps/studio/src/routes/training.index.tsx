import { createFileRoute } from "@tanstack/react-router";
import { Training } from "@/features/training/ui/training-page";

export const Route = createFileRoute("/training/")({ component: Training });
