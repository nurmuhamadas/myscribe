import {
  requestBlob,
  requestJson,
  requestVoid,
  triggerBlobDownload,
} from "@/lib/api";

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

export interface UpdateItemInput {
  name: string;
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

export const ITEMS_POLL_INTERVAL_MS = 1200;

export function isItemActiveStatus(status: ItemStatus): boolean {
  return status === "queued" || status === "transcribing";
}

export function hasActiveItems(
  items: readonly Pick<Item, "status">[] | undefined,
): boolean {
  return Boolean(items?.some((item) => isItemActiveStatus(item.status)));
}

export function projectItemsQueryKey(
  projectId: string,
  folderId: string | null = null,
) {
  return ["projects", projectId, "items", folderId ?? "root"] as const;
}

export function itemQueryKey(itemId: string) {
  return ["items", itemId] as const;
}

export function listProjectItems(
  projectId: string,
  folderId?: string | null,
): Promise<Item[]> {
  const query = folderId ? `?folder_id=${encodeURIComponent(folderId)}` : "";
  return requestJson<Item[]>(`/api/projects/${projectId}/items${query}`, {
    fallbackError: "Failed to load Items.",
  });
}

export function formatItemDuration(durationSeconds: number): string {
  const totalSeconds = Math.max(0, Math.round(durationSeconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const paddedMinutes = String(minutes).padStart(2, "0");
  const paddedSeconds = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${paddedMinutes}:${paddedSeconds}`;
  }
  return `${paddedMinutes}:${paddedSeconds}`;
}

export function formatItemUploadedAt(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatItemStatus(
  item: Pick<Item, "status" | "progress">,
): string {
  switch (item.status) {
    case "queued":
      return "Queued";
    case "transcribing":
      return `Transcribing ${item.progress}%`;
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
  }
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

export function updateItem(
  itemId: string,
  input: UpdateItemInput,
): Promise<Item> {
  return requestJson<Item>(`/api/items/${itemId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    fallbackError: "Failed to rename Item.",
  });
}

export function retryItem(itemId: string): Promise<Item> {
  return requestJson<Item>(`/api/items/${itemId}/retry`, {
    method: "POST",
    fallbackError: "Failed to retry Item.",
  });
}

export function deleteItem(itemId: string): Promise<void> {
  return requestVoid(`/api/items/${itemId}`, {
    method: "DELETE",
    fallbackError: "Failed to delete Item.",
  });
}

export async function downloadItemAudio(
  item: Pick<Item, "id" | "name" | "audio_original_extension">,
): Promise<void> {
  const { blob, filename } = await requestBlob(`/api/items/${item.id}/audio`, {
    fallbackError: "Failed to download Audio Source.",
  });
  const fallbackFilename = `${item.name}${item.audio_original_extension}`;
  triggerBlobDownload(blob, filename ?? fallbackFilename);
}
