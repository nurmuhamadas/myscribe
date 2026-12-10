import { ApiError, apiUrl, parseErrorMessage } from "@/lib/api";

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

export function sortFoldersAlphabetically(folders: Folder[]): Folder[] {
  return [...folders].sort((a, b) => {
    const aName = a.name.toLowerCase();
    const bName = b.name.toLowerCase();
    if (aName < bName) return -1;
    if (aName > bName) return 1;
    return a.id.localeCompare(b.id);
  });
}

export async function listProjectFolders(projectId: string): Promise<Folder[]> {
  const response = await fetch(apiUrl(`/api/projects/${projectId}/folders`));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to load Folders."),
    );
  }
  return (await response.json()) as Folder[];
}

export async function getFolder(folderId: string): Promise<FolderDetail> {
  const response = await fetch(apiUrl(`/api/folders/${folderId}`));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to load Folder."),
    );
  }
  return (await response.json()) as FolderDetail;
}

export async function createFolder(
  projectId: string,
  input: CreateFolderInput,
): Promise<Folder> {
  const response = await fetch(apiUrl(`/api/projects/${projectId}/folders`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: input.name,
      parent_id: input.parent_id ?? null,
    }),
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to create Folder."),
    );
  }
  return (await response.json()) as Folder;
}

export async function updateFolder(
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

  const response = await fetch(apiUrl(`/api/folders/${folderId}`), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to update Folder."),
    );
  }
  return (await response.json()) as Folder;
}

export async function deleteFolder(folderId: string): Promise<void> {
  const response = await fetch(apiUrl(`/api/folders/${folderId}`), {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to delete Folder."),
    );
  }
}
