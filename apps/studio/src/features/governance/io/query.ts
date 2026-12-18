import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";
import { Gov, Scan } from "../domain/schemas";

export const govQuery = () => queryOptions({ queryKey: ["gov"], queryFn: () => api(Gov, "GET", "gov") });
export const savePolicy = act(Any, "PUT", "gov/policy", [["gov"]]);
export const approveRequest = act(Any, "POST", "gov/request/approve", [["gov"]]);
export const scanText = act(Scan, "POST", "gov/scan");
