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
  foldersQueryKeyPrefix,
  projectFoldersQueryKey,
  updateFolder,
  type Folder,
} from "@/lib/folders";

const MAX_FOLDER_NAME_LENGTH = 255;

interface RenameFolderDialogProps {
  projectId: string;
  folder: Folder | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface RenameFolderFormProps {
  projectId: string;
  folder: Folder;
  onClose: () => void;
}

function RenameFolderForm({
  projectId,
  folder,
  onClose,
}: RenameFolderFormProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(folder.name);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const renameMutation = useMutation({
    mutationFn: (trimmedName: string) =>
      updateFolder(folder.id, { name: trimmedName }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectFoldersQueryKey(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: foldersQueryKeyPrefix,
        }),
      ]);
      onClose();
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to rename Folder.",
      );
    },
  });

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
    renameMutation.mutate(trimmedName);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="rename-folder-name">Name</Label>
        <Input
          id="rename-folder-name"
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
          onClick={onClose}
          disabled={renameMutation.isPending}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={renameMutation.isPending}>
          {renameMutation.isPending ? "Saving..." : "Save changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameFolderDialog({
  projectId,
  folder,
  open,
  onOpenChange,
}: RenameFolderDialogProps) {
  return (
    <Dialog open={open && folder !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename Folder</DialogTitle>
          <DialogDescription>
            Choose a new name for this Folder.
          </DialogDescription>
        </DialogHeader>

        {folder && open ? (
          <RenameFolderForm
            key={folder.id}
            projectId={projectId}
            folder={folder}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
