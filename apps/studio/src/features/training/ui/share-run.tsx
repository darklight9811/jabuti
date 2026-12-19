import { CopyButton } from "@/shared/components/copy-button";
import { getServerUrl } from "@/shared/lib/server-url";
import { useJoinKey } from "@/features/auth/io/hooks";
import { joinLink } from "@/features/training/helpers/join-link";

/** Copy the link that lets someone join the run in progress. Only the owner may read the join key, so only they see it. */
export function ShareRun() {
  const { data } = useJoinKey();
  if (!data) return null;
  const url = getServerUrl();
  return <CopyButton label="Share" text={joinLink(data.address ? url.replace(/\/\/(localhost|127\.0\.0\.1)\b/, `//${data.address}`) : url, data.key)} />;
}
