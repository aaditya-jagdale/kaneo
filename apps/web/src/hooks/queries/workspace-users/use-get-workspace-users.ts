import { useQuery } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";

type GetWorkspaceUsersRequest = {
  workspaceId?: string;
  all?: boolean;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDirection?: "asc" | "desc";
  filterField?: string;
  filterOperator?: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "contains";
  filterValue?: string;
};

function useGetWorkspaceUsers({
  workspaceId,
  all = false,
  limit,
  offset,
  sortBy,
  sortDirection,
  filterField,
  filterOperator,
  filterValue,
}: GetWorkspaceUsersRequest) {
  return useQuery({
    queryKey: [
      "workspace-users",
      workspaceId,
      limit,
      offset,
      sortBy,
      sortDirection,
      filterField,
      filterOperator,
      filterValue,
      all,
    ],
    enabled: !!workspaceId,
    queryFn: async () => {
      const members = [];
      let pageOffset = 0;
      let total = 0;
      do {
        const { data, error } = await authClient.organization.listMembers({
          query: {
            organizationId: workspaceId,
            ...(all && { limit: 500, offset: pageOffset, sortBy: "id" }),
          },
        });

        if (error) {
          throw new Error(error.message || "Failed to get workspace users");
        }

        if (data.members.length === 0) break;
        members.push(...data.members);
        pageOffset = members.length;
        total = data.total;
      } while (all && pageOffset < total);
      return members;
    },
  });
}

export default useGetWorkspaceUsers;
