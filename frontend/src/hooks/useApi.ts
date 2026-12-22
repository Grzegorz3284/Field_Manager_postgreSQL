import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GroupDto, TerritoryListItem, UserListItem } from "@fm/shared";
import { api, qs } from "../utils/api";
import { useToast } from "../components/common/ui";

export function useUsers(cid: string, params: { q?: string; groupId?: string; archived?: boolean } = {}) {
  return useQuery({
    queryKey: ["users", cid, params],
    queryFn: () => api.get<UserListItem[]>(`/congregations/${cid}/users${qs(params)}`),
  });
}

export function useGroups(cid: string) {
  return useQuery({ queryKey: ["groups", cid], queryFn: () => api.get<GroupDto[]>(`/congregations/${cid}/groups`) });
}

export function useTerritories(cid: string, params: { q?: string; number?: string; status?: string } = {}) {
  return useQuery({
    queryKey: ["territories", cid, params],
    queryFn: () => api.get<TerritoryListItem[]>(`/congregations/${cid}/territories${qs(params)}`),
  });
}

/** Cofnięcie zdarzenia + odświeżenie wszystkich list. */
export function useRevert(cid: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ eventId, reason }: { eventId: number; reason: string }) =>
      api.command<{ revertEventId: number }>(`/congregations/${cid}/events/${eventId}/revert`, { reason }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast({ kind: "info", message: "Operacja cofnięta." });
    },
  });
}

/** Komenda z toastem „Cofnij” (przydział, zwrot, przekazanie). */
export function useCommandWithUndo<TVars>(
  cid: string,
  fn: (vars: TVars) => Promise<{ eventId: number }>,
  successMessage: (vars: TVars) => string,
) {
  const qc = useQueryClient();
  const toast = useToast();
  const revert = useRevert(cid);
  return useMutation({
    mutationFn: fn,
    onSuccess: (res, vars) => {
      void qc.invalidateQueries();
      toast({
        kind: "info",
        message: successMessage(vars),
        action: {
          label: "Cofnij",
          run: () =>
            revert.mutate(
              { eventId: res.eventId, reason: "Cofnięte z powiadomienia tuż po operacji" },
              { onError: (e) => toast({ kind: "error", message: e.message }) },
            ),
        },
      });
    },
    onError: (e) => toast({ kind: "error", message: e.message }),
  });
}
