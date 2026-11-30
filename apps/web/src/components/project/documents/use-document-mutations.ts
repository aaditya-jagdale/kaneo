import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createDocument,
  saveDocument,
  deleteDocument,
} from "@/fetchers/project/document-actions";

export function useDocumentMutations(projectId: string) {
  const client = useQueryClient();
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["project-documents", projectId] }),
      client.invalidateQueries({ queryKey: ["tasks", projectId] }),
    ]);
  };
  return {
    create: useMutation({
      mutationFn: (filename: string) => createDocument(projectId, filename),
      onSuccess: refresh,
    }),
    save: useMutation({
      mutationFn: ({
        id,
        content,
        version,
      }: {
        id: string;
        content: string;
        version: string;
      }) => saveDocument(projectId, id, content, version),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteDocument(projectId, id),
      onSuccess: refresh,
    }),
  };
}
