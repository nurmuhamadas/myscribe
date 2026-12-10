import { requestJson } from "@/lib/api";

export type ItemLanguage = "id" | "en";
export type ItemStatus = "queued" | "transcribing" | "completed" | "failed";

export interface Item {
  id: string;
  project_id: string;
  folder_id: string | null;
  name: string;
  language: ItemLanguage;
  duration_seconds: number;
  status: ItemStatus;
  progress: number;
  error_message: string | null;
  audio_original_extension: string;
  created_at: string;
  updated_at: string;
}

export interface UploadItemInput {
  file: File;
  language: ItemLanguage;
  folderId?: string | null;
}

export const ACCEPTED_AUDIO_EXTENSIONS = [
  ".mp3",
  ".mp4",
  ".wav",
  ".m4a",
  ".flac",
  ".ogg",
  ".aac",
  ".opus",
  ".webm",
] as const;

export const ACCEPTED_AUDIO_ACCEPT = [
  ...ACCEPTED_AUDIO_EXTENSIONS,
  "audio/*",
  "video/mp4",
  "video/webm",
].join(",");

export const itemsQueryKeyPrefix = ["items"] as const;

export function projectItemsQueryKey(
  projectId: string,
  folderId: string | null = null,
) {
  return ["projects", projectId, "items", folderId ?? "root"] as const;
}

export function itemQueryKey(itemId: string) {
  return ["items", itemId] as const;
}

export function uploadItem(
  projectId: string,
  input: UploadItemInput,
): Promise<Item> {
  const formData = new FormData();
  formData.append("file", input.file);
  formData.append("language", input.language);
  if (input.folderId) {
    formData.append("folder_id", input.folderId);
  }

  return requestJson<Item>(`/api/projects/${projectId}/items`, {
    method: "POST",
    body: formData,
    fallbackError: "Failed to upload Audio Source.",
  });
}
