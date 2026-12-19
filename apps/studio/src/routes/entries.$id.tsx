import { createFileRoute } from "@tanstack/react-router";
import { EntryListPage } from "@/features/datasets/ui/entry-list-page";

export const Route = createFileRoute("/entries/$id")({ component: Page });
function Page() {
  return <EntryListPage id={Route.useParams().id} />;
}
