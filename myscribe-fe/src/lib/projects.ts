import { apiUrl } from "@/lib/api";

export interface Project {
  id: string;
  name: string;
  description: string | null;
  folder_count: number;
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

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export const projectsQueryKey = ["projects"] as const;

export function projectQueryKey(projectId: string) {
  return ["projects", projectId] as const;
}

async function parseErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const body = (await response.json()) as {
      detail?: string | Array<{ msg?: string }>;
    };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail;
    }
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const firstMessage = body.detail[0]?.msg;
      if (firstMessage) {
        return firstMessage;
      }
    }
  } catch {
    // Ignore JSON parse errors and fall back to default message.
  }
  return fallback;
}

export async function listProjects(): Promise<Project[]> {
  const response = await fetch(apiUrl("/api/projects"));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to load Projects."),
    );
  }
  return (await response.json()) as Project[];
}

export async function createProject(
  input: CreateProjectInput,
): Promise<Project> {
  const response = await fetch(apiUrl("/api/projects"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to create Project."),
    );
  }
  return (await response.json()) as Project;
}

export async function getProject(projectId: string): Promise<Project> {
  const response = await fetch(apiUrl(`/api/projects/${projectId}`));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to load Project."),
    );
  }
  return (await response.json()) as Project;
}

export async function updateProject(
  projectId: string,
  input: UpdateProjectInput,
): Promise<Project> {
  const response = await fetch(apiUrl(`/api/projects/${projectId}`), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to update Project."),
    );
  }
  return (await response.json()) as Project;
}

export async function deleteProject(projectId: string): Promise<void> {
  const response = await fetch(apiUrl(`/api/projects/${projectId}`), {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, "Failed to delete Project."),
    );
  }
}
