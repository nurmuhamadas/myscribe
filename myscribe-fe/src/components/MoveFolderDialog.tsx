import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Folder as FolderIcon, FolderOpen } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  foldersQueryKeyPrefix,
  projectFoldersQueryKey,
  sortFoldersAlphabetically,
  updateFolder,
  type Folder,
} from "@/lib/folders";
import { cn } from "@/lib/utils";

const PROJECT_ROOT_VALUE = "__project_root__";

interface MoveFolderDialogProps {
  projectId: string;
  projectName: string;
  folder: Folder | null;
  folders: Folder[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface MoveFolderFormProps {
  projectId: string;
  projectName: string;
  folder: Folder;
  folders: Folder[];
  onClose: () => void;
}

interface FlattenedFolderOption {
  folder: Folder;
  depth: number;
  disabled: boolean;
}

function buildDestinationOptions(
  folders: Folder[],
  movingFolderId: string,
): FlattenedFolderOption[] {
  const childrenByParent = new Map<string | null, Folder[]>();
  for (const item of folders) {
    const siblings = childrenByParent.get(item.parent_id) ?? [];
    siblings.push(item);
    childrenByParent.set(item.parent_id, siblings);
  }
  for (const [parentKey, siblings] of childrenByParent.entries()) {
    childrenByParent.set(parentKey, sortFoldersAlphabetically(siblings));
  }

  const invalidIds = new Set<string>([movingFolderId]);
  const queue: string[] = [movingFolderId];
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId) continue;
    const children = childrenByParent.get(currentId) ?? [];
    for (const child of children) {
      if (!invalidIds.has(child.id)) {
        invalidIds.add(child.id);
        queue.push(child.id);
      }
    }
  }

  const options: FlattenedFolderOption[] = [];
  function visit(parentId: string | null, depth: number) {
    const children = childrenByParent.get(parentId) ?? [];
    for (const child of children) {
      options.push({
        folder: child,
        depth,
        disabled: invalidIds.has(child.id),
      });
      visit(child.id, depth + 1);
    }
  }
  visit(null, 1);

  return options;
}

function MoveFolderForm({
  projectId,
  projectName,
  folder,
  folders,
  onClose,
}: MoveFolderFormProps) {
  const queryClient = useQueryClient();
  const [selectedParentId, setSelectedParentId] = useState<string | null>(
    folder.parent_id,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const destinationOptions = useMemo(
    () => buildDestinationOptions(folders, folder.id),
    [folders, folder.id],
  );

  const moveMutation = useMutation({
    mutationFn: (targetParentId: string | null) =>
      updateFolder(folder.id, { parent_id: targetParentId }),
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
        error instanceof Error ? error.message : "Failed to move Folder.",
      );
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    moveMutation.mutate(selectedParentId);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div
        role="radiogroup"
        aria-label="Destination location"
        className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2"
      >
        <label
          className={cn(
            "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
            selectedParentId === null
              ? "bg-accent text-accent-foreground font-medium"
              : "hover:bg-accent/50",
          )}
        >
          <input
            type="radio"
            name="move-destination"
            value={PROJECT_ROOT_VALUE}
            checked={selectedParentId === null}
            onChange={() => {
              setSelectedParentId(null);
              if (errorMessage) {
                setErrorMessage(null);
              }
            }}
            className="accent-primary"
          />
          <FolderOpen
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden="true"
          />
          <span className="truncate">{projectName} (Project root)</span>
        </label>

        {destinationOptions.map(({ folder: candidate, depth, disabled }) => {
          const isSelected = selectedParentId === candidate.id;
          return (
            <label
              key={candidate.id}
              style={{ paddingLeft: `${depth * 16 + 10}px` }}
              className={cn(
                "flex items-center gap-2.5 rounded-md py-2 pr-2.5 text-sm transition-colors",
                disabled
                  ? "text-muted-foreground cursor-not-allowed opacity-50"
                  : isSelected
                    ? "bg-accent text-accent-foreground cursor-pointer font-medium"
                    : "hover:bg-accent/50 cursor-pointer",
              )}
            >
              <input
                type="radio"
                name="move-destination"
                value={candidate.id}
                checked={isSelected}
                disabled={disabled}
                onChange={() => {
                  setSelectedParentId(candidate.id);
                  if (errorMessage) {
                    setErrorMessage(null);
                  }
                }}
                className="accent-primary"
              />
              <FolderIcon
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{candidate.name}</span>
            </label>
          );
        })}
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
          disabled={moveMutation.isPending}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={moveMutation.isPending}>
          {moveMutation.isPending ? "Moving..." : "Move here"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MoveFolderDialog({
  projectId,
  projectName,
  folder,
  folders,
  open,
  onOpenChange,
}: MoveFolderDialogProps) {
  return (
    <Dialog open={open && folder !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move Folder</DialogTitle>
          <DialogDescription>
            Choose a destination for{" "}
            <span className="text-foreground font-medium">{folder?.name}</span>{" "}
            within {projectName}.
          </DialogDescription>
        </DialogHeader>

        {folder && open ? (
          <MoveFolderForm
            key={folder.id}
            projectId={projectId}
            projectName={projectName}
            folder={folder}
            folders={folders}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
