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
import { Textarea } from "@/components/ui/textarea";
import {
  projectQueryKey,
  projectsQueryKey,
  updateProject,
  type Project,
} from "@/lib/projects";

const MAX_PROJECT_NAME_LENGTH = 255;

interface EditProjectDialogProps {
  project: Project | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface EditProjectFormProps {
  project: Project;
  onClose: () => void;
}

function EditProjectForm({ project, onClose }: EditProjectFormProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const updateMutation = useMutation({
    mutationFn: (input: { name: string; description: string | null }) =>
      updateProject(project.id, input),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: projectsQueryKey }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(project.id),
        }),
      ]);
      onClose();
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to update Project.",
      );
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage("Project name is required.");
      return;
    }
    if (trimmedName.length > MAX_PROJECT_NAME_LENGTH) {
      setErrorMessage(
        `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters.`,
      );
      return;
    }

    const trimmedDescription = description.trim();
    setErrorMessage(null);
    updateMutation.mutate({
      name: trimmedName,
      description: trimmedDescription || null,
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="edit-project-name">Name</Label>
        <Input
          id="edit-project-name"
          name="name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (errorMessage) {
              setErrorMessage(null);
            }
          }}
          placeholder="e.g., Client Interviews"
          aria-invalid={errorMessage !== null}
          autoFocus
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="edit-project-description">Description (optional)</Label>
        <Textarea
          id="edit-project-description"
          name="description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Add context about this Project"
          rows={3}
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
          disabled={updateMutation.isPending}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={updateMutation.isPending}>
          {updateMutation.isPending ? "Saving..." : "Save changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EditProjectDialog({
  project,
  open,
  onOpenChange,
}: EditProjectDialogProps) {
  return (
    <Dialog open={open && project !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Project</DialogTitle>
          <DialogDescription>
            Update this Project&apos;s name or description.
          </DialogDescription>
        </DialogHeader>

        {project && open ? (
          <EditProjectForm
            key={project.id}
            project={project}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
