import { useMutation, useQuery } from "@tanstack/react-query";
import { clearNotices, markRead, notificationsQuery } from "./query";

export const useNotifications = () => useQuery(notificationsQuery());
export const useMarkRead = () => useMutation(markRead());
export const useClearNotices = () => useMutation(clearNotices());
