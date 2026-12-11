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
  itemQueryKey,
  itemsQueryKeyPrefix,
  projectItemsQueryKey,
  updateItem,
  type Item,
} from "@/lib/items";
import { validateName } from "@/lib/naming";

interface RenameItemDialogProps {
  projectId: string;
  item: Item | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface RenameItemFormProps {
  projectId: string;
  item: Item;
  onClose: () => void;
}

function RenameItemForm({ projectId, item, onClose }: RenameItemFormProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(item.name);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const renameMutation = useMutation({
    mutationFn: (trimmedName: string) =>
      updateItem(item.id, { name: trimmedName }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectItemsQueryKey(projectId, item.folder_id),
        }),
        queryClient.invalidateQueries({
          queryKey: itemQueryKey(item.id),
        }),
        queryClient.invalidateQueries({
          queryKey: itemsQueryKeyPrefix,
        }),
      ]);
      onClose();
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to rename Item.",
      );
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validation = validateName(name, "Item");
    if (!validation.ok) {
      setErrorMessage(validation.error);
      return;
    }

    setErrorMessage(null);
    renameMutation.mutate(validation.value);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="rename-item-name">Name</Label>
        <Input
          id="rename-item-name"
          name="name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (errorMessage) {
              setErrorMessage(null);
            }
          }}
          placeholder="e.g., Keynote Interview"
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

export function RenameItemDialog({
  projectId,
  item,
  open,
  onOpenChange,
}: RenameItemDialogProps) {
  return (
    <Dialog open={open && item !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename Item</DialogTitle>
          <DialogDescription>
            Choose a new name for this Item.
          </DialogDescription>
        </DialogHeader>

        {item && open ? (
          <RenameItemForm
            key={item.id}
            projectId={projectId}
            item={item}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
