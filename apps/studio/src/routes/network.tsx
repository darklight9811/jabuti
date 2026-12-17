import { createFileRoute } from "@tanstack/react-router";
import { Network } from "@/features/network/ui/network-page";

export const Route = createFileRoute("/network")({ component: Network });
