import { createFileRoute } from "@tanstack/react-router";
import { ModelPage } from "@/features/models/ui/model-page";

export const Route = createFileRoute("/models/$kind/$name")({ component: Page });
function Page() {
  const { kind, name } = Route.useParams();
  return <ModelPage kind={kind} name={name} />;
}
