import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { registerWebMcp } from "@/features/webmcp/app/register";

/** Offers the studio's tools to a browser agent while a signed-in page is open (the tools need the account, so not before the sign-in). */
export function WebMcpBridge() {
  const go = useNavigate();
  useEffect(() => registerWebMcp((to) => void go({ to })), [go]);
  return null;
}
