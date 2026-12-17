import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { StorageList, Steps } from "../domain/schemas";

export const storageQuery = (enabled: boolean) => queryOptions({ queryKey: ["storage"], queryFn: () => api(StorageList, "GET", "storage"), enabled });
export const stepsQuery = (enabled: boolean) => queryOptions({ queryKey: ["onboarding-steps"], queryFn: () => api(Steps, "GET", "onboarding/steps?lang=en"), enabled });
