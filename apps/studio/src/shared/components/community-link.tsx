import { ExternalLink } from "lucide-react";

// ponytail: the public page; a server pointed elsewhere with JABUTI_STATS_URL still links here, ask the server for it if that starts to matter
export const COMMUNITY_URL = "https://highscore-prod.apps.upuai.cloud";

export const CommunityLink = ({ children = "Community statistics" }: { children?: string }) => (
  <a href={COMMUNITY_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4">
    {children}
    <ExternalLink className="size-3.5" />
  </a>
);
