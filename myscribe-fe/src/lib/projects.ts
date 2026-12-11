import { ApiError, requestJson, requestVoid } from "@/lib/api";

export { ApiError };

export interface Project {
  id: string;
  name: string;
  description: string | null;
  folder_count: number;
  item_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
}

export const projectsQueryKey = ["projects"] as const;

export function projectQueryKey(projectId: string) {
  return ["projects", projectId] as const;
}

export function listProjects(): Promise<Project[]> {
  return requestJson<Project[]>("/api/projects", {
    fallbackError: "Failed to load Projects.",
  });
}

export function createProject(input: CreateProjectInput): Promise<Project> {
  return requestJson<Project>("/api/projects", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    fallbackError: "Failed to create Project.",
  });
}

export function getProject(projectId: string): Promise<Project> {
  return requestJson<Project>(`/api/projects/${projectId}`, {
    fallbackError: "Failed to load Project.",
  });
}

export function updateProject(
  projectId: string,
  input: UpdateProjectInput,
): Promise<Project> {
  return requestJson<Project>(`/api/projects/${projectId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    fallbackError: "Failed to update Project.",
  });
}

export function deleteProject(projectId: string): Promise<void> {
  return requestVoid(`/api/projects/${projectId}`, {
    method: "DELETE",
    fallbackError: "Failed to delete Project.",
  });
}
