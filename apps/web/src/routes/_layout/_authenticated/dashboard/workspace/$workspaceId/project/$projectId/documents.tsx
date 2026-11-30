import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import ProjectLayout from "@/components/common/project-layout";
import { ProjectDocuments } from "@/components/project/documents/project-documents";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/documents",
)({
  validateSearch: z.object({ document: z.string().optional() }),
  component: DocumentsRoute,
});

function DocumentsRoute() {
  const { workspaceId, projectId } = Route.useParams();
  const { document } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProjectLayout
      workspaceId={workspaceId}
      projectId={projectId}
      activeView="documents"
    >
      <ProjectDocuments
        key={projectId}
        projectId={projectId}
        selectedId={document}
        onSelect={(id) =>
          void navigate({ search: { document: id }, replace: true })
        }
      />
    </ProjectLayout>
  );
}
