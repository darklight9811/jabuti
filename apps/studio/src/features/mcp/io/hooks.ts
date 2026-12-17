import { useMutation, useQuery } from "@tanstack/react-query";
import { callMcpTool, mcpServersQuery, mcpToolsQuery, saveMcpServers } from "./query";

export const useMcpServers = () => useQuery(mcpServersQuery());
export const useMcpTools = (enabled = true) => useQuery(mcpToolsQuery(enabled));
export const useSaveMcpServers = () => useMutation(saveMcpServers());
export const useCallMcpTool = () => useMutation({ mutationFn: callMcpTool });
