import type { getProjectDocuments } from "@/fetchers/project/get-project-documents";

export type ProjectDocument = Awaited<
  ReturnType<typeof getProjectDocuments>
>["documents"][number];
