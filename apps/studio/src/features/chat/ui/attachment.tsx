import { useEffect, useState } from "react";
import { Att } from "@/features/chat/domain/types";

export function Attachment({ a }: { a: Att }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(a.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [a.blob]);
  if (!url) return null;
  return a.kind === "image" ? <img src={url} alt={a.name} className="max-h-56 rounded-xl border" /> : <audio controls src={url} className="h-9 max-w-full" />;
}
