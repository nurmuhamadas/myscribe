import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createFolder,
  folderQueryKey,
  projectFoldersQueryKey,
} from "@/lib/folders";
import { projectQueryKey, projectsQueryKey } from "@/lib/projects";

const MAX_FOLDER_NAME_LENGTH = 255;

interface CreateFolderDialogProps {
  projectId: string;
  parentId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateFolderDialog({
  projectId,
  parentId = null,
  open,
  onOpenChange,
}: CreateFolderDialogProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (trimmedName: string) =>
      createFolder(projectId, {
        name: trimmedName,
        parent_id: parentId,
      }),
    onSuccess: async () => {
      const invalidations = [
        queryClient.invalidateQueries({
          queryKey: projectFoldersQueryKey(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectsQueryKey,
        }),
      ];
      if (parentId) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: folderQueryKey(parentId),
          }),
        );
      }
      await Promise.all(invalidations);
      resetForm();
      onOpenChange(false);
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create Folder.",
      );
    },
  });

  function resetForm() {
    setName("");
    setErrorMessage(null);
    createMutation.reset();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage("Folder name is required.");
      return;
    }
    if (trimmedName.length > MAX_FOLDER_NAME_LENGTH) {
      setErrorMessage(
        `Folder name must be at most ${MAX_FOLDER_NAME_LENGTH} characters.`,
      );
      return;
    }

    setErrorMessage(null);
    createMutation.mutate(trimmedName);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Folder</DialogTitle>
          <DialogDescription>
            Create a Folder to organize transcripts and nested Folders.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="folder-name">Name</Label>
            <Input
              id="folder-name"
              name="name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (errorMessage) {
                  setErrorMessage(null);
                }
              }}
              placeholder="e.g., 2026/04 or Interviews"
              aria-invalid={errorMessage !== null}
              autoFocus
            />
          </div>

          {errorMessage ? (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Creating..." : "Create Folder"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
