import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  deleteItem,
  downloadItemAudio,
  itemQueryKey,
  projectItemsQueryKey,
  retryItem,
  type Item,
  type ItemDetail,
} from "@/lib/items";
import { projectQueryKey, projectsQueryKey } from "@/lib/projects";

export const ITEM_DELETE_WARNING_TEXT =
  "Its Audio Source and Transcript will be permanently deleted. This action cannot be undone.";

export interface UseItemActionsOptions {
  onDeleteSuccess?: (deleted: Item) => void;
}

export function useItemActions(options: UseItemActionsOptions = {}) {
  const queryClient = useQueryClient();
  const [actionErrorMessage, setActionErrorMessage] = useState<string | null>(
    null,
  );
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(
    null,
  );
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(
    null,
  );

  const retryItemMutation = useMutation({
    mutationFn: (target: Item) => retryItem(target.id),
    onMutate: () => {
      setActionErrorMessage(null);
    },
    onSuccess: async (retried) => {
      const listKey = projectItemsQueryKey(
        retried.project_id,
        retried.folder_id,
      );
      queryClient.setQueryData<Item[]>(listKey, (current) =>
        current?.map((existing) =>
          existing.id === retried.id ? retried : existing,
        ),
      );
      queryClient.setQueryData<ItemDetail>(
        itemQueryKey(retried.id),
        (current) =>
          current ? { ...current, ...retried, segments: [] } : current,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listKey }),
        queryClient.invalidateQueries({ queryKey: itemQueryKey(retried.id) }),
      ]);
    },
    onError: (error) => {
      setActionErrorMessage(
        error instanceof Error ? error.message : "Failed to retry Item.",
      );
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (target: Item) => deleteItem(target.id),
    onSuccess: async (_data, deleted) => {
      setDeleteErrorMessage(null);
      options.onDeleteSuccess?.(deleted);

      queryClient.removeQueries({ queryKey: itemQueryKey(deleted.id) });

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectItemsQueryKey(deleted.project_id, deleted.folder_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({ queryKey: projectsQueryKey }),
      ]);
    },
    onError: (error) => {
      setDeleteErrorMessage(
        error instanceof Error ? error.message : "Failed to delete Item.",
      );
    },
  });

  async function handleDownloadItemAudio(item: Item) {
    setActionErrorMessage(null);
    setDownloadingItemId(item.id);
    try {
      await downloadItemAudio(item);
    } catch (error) {
      setActionErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to download Audio Source.",
      );
    } finally {
      setDownloadingItemId((current) => (current === item.id ? null : current));
    }
  }

  return {
    actionErrorMessage,
    deleteErrorMessage,
    setDeleteErrorMessage,
    downloadingItemId,
    retryItemMutation,
    deleteItemMutation,
    handleDownloadItemAudio,
  };
}
