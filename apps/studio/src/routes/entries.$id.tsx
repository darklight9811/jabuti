import { createFileRoute } from "@tanstack/react-router";
import { DatasetPage } from "@/features/datasets/ui/dataset-page";

export const Route = createFileRoute("/entries/$id")({ component: Page });
function Page() {
  return <DatasetPage id={Route.useParams().id} />;
}
