import { requestJson, requestVoid } from "@/lib/api";
import { sortByNameAlphabetically } from "@/lib/naming";

export interface Folder {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface FolderBreadcrumb {
  id: string;
  name: string;
}

export interface FolderDetail extends Folder {
  breadcrumbs: FolderBreadcrumb[];
  folders: Folder[];
}

export interface CreateFolderInput {
  name: string;
  parent_id?: string | null;
}

export interface UpdateFolderInput {
  name?: string;
  parent_id?: string | null;
}

export const foldersQueryKeyPrefix = ["folders"] as const;

export function projectFoldersQueryKey(projectId: string) {
  return ["projects", projectId, "folders"] as const;
}

export function folderQueryKey(folderId: string) {
  return ["folders", folderId] as const;
}

export function groupFoldersByParent(
  folders: Folder[],
): Map<string | null, Folder[]> {
  const byParent = new Map<string | null, Folder[]>();
  for (const folder of folders) {
    const siblings = byParent.get(folder.parent_id) ?? [];
    siblings.push(folder);
    byParent.set(folder.parent_id, siblings);
  }
  for (const [parentKey, siblings] of byParent.entries()) {
    byParent.set(parentKey, sortByNameAlphabetically(siblings));
  }
  return byParent;
}

export function collectFolderSubtreeIds(
  folders: Folder[],
  rootFolderId: string,
): Set<string> {
  const childrenByParent = groupFoldersByParent(folders);
  const subtreeIds = new Set<string>([rootFolderId]);
  const queue: string[] = [rootFolderId];
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId) continue;
    for (const child of childrenByParent.get(currentId) ?? []) {
      if (!subtreeIds.has(child.id)) {
        subtreeIds.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return subtreeIds;
}

export function listProjectFolders(projectId: string): Promise<Folder[]> {
  return requestJson<Folder[]>(`/api/projects/${projectId}/folders`, {
    fallbackError: "Failed to load Folders.",
  });
}

export function getFolder(folderId: string): Promise<FolderDetail> {
  return requestJson<FolderDetail>(`/api/folders/${folderId}`, {
    fallbackError: "Failed to load Folder.",
  });
}

export function createFolder(
  projectId: string,
  input: CreateFolderInput,
): Promise<Folder> {
  return requestJson<Folder>(`/api/projects/${projectId}/folders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: input.name,
      parent_id: input.parent_id ?? null,
    }),
    fallbackError: "Failed to create Folder.",
  });
}

export function updateFolder(
  folderId: string,
  input: UpdateFolderInput,
): Promise<Folder> {
  const payload: Record<string, string | null> = {};
  if (input.name !== undefined) {
    payload.name = input.name;
  }
  if ("parent_id" in input) {
    payload.parent_id = input.parent_id ?? null;
  }

  return requestJson<Folder>(`/api/folders/${folderId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    fallbackError: "Failed to update Folder.",
  });
}

export function deleteFolder(folderId: string): Promise<void> {
  return requestVoid(`/api/folders/${folderId}`, {
    method: "DELETE",
    fallbackError: "Failed to delete Folder.",
  });
}
