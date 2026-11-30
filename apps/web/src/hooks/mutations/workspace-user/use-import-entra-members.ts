import { useMutation, useQueryClient } from "@tanstack/react-query";
import { importEntraMembers } from "@/fetchers/workspace-user/import-entra-members";

export function useImportEntraMembers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: importEntraMembers,
    onSuccess: (_, { param: { workspaceId } }) =>
      Promise.all(
        [
          ["workspace", "full", workspaceId],
          ["workspace-invites", workspaceId],
          ["workspace-users", workspaceId],
          ["active-workspace-users", workspaceId],
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}
