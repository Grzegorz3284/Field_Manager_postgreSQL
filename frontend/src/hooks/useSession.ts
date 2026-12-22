// Sesja zalogowanego użytkownika i kontekst zboru (zamiast Redux „assignCongregation”).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router";
import { can, type MeResponse, type Permission } from "@fm/shared";
import { api, ApiError } from "../utils/api";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.get<MeResponse>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

/** Zbór roboczy z adresu /c/:cid – backend i tak weryfikuje dostęp. */
export function useCid(): string {
  const { cid } = useParams();
  if (!cid) throw new Error("Brak zboru w adresie");
  return cid;
}

export function useCan() {
  const { data } = useMe();
  return (p: Permission) => can(data?.user.role, p);
}

export function useResetSession() {
  const qc = useQueryClient();
  return () => qc.clear();
}
