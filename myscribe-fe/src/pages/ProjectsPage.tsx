import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FileAudio,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { CreateProjectDialog } from "@/components/CreateProjectDialog";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { EditProjectDialog } from "@/components/EditProjectDialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { sortByNameAlphabetically } from "@/lib/naming";
import {
  deleteProject,
  listProjects,
  projectQueryKey,
  projectsQueryKey,
  type Project,
} from "@/lib/projects";

function formatFolderCount(count: number): string {
  return count === 1 ? "1 Folder" : `${count} Folders`;
}

function formatItemCount(count: number): string {
  return count === 1 ? "1 Item" : `${count} Items`;
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(
    null,
  );
  const projectsQuery = useQuery({
    queryKey: projectsQueryKey,
    queryFn: listProjects,
  });

  const deleteMutation = useMutation({
    mutationFn: (projectId: string) => deleteProject(projectId),
    onSuccess: async (_data, projectId) => {
      queryClient.removeQueries({ queryKey: projectQueryKey(projectId) });
      await queryClient.invalidateQueries({ queryKey: projectsQueryKey });
      setDeletingProject(null);
      setDeleteErrorMessage(null);
    },
    onError: (error) => {
      setDeleteErrorMessage(
        error instanceof Error ? error.message : "Failed to delete Project.",
      );
    },
  });

  const projects = sortByNameAlphabetically(projectsQuery.data ?? []);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-6">
        <h1 className="text-3xl font-semibold tracking-tight">Projects</h1>
        <Button type="button" onClick={() => setIsCreateDialogOpen(true)}>
          <Plus />
          New Project
        </Button>
      </header>

      {projectsQuery.isLoading ? (
        <p className="text-muted-foreground text-sm">Loading Projects...</p>
      ) : projectsQuery.isError ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
        >
          {projectsQuery.error.message}
        </div>
      ) : projects.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed px-6 py-16 text-center">
          <div className="bg-muted flex size-12 items-center justify-center rounded-full">
            <FolderOpen className="text-muted-foreground size-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-medium">No Projects yet</h2>
            <p className="text-muted-foreground max-w-md text-sm">
              Create your first Project to start organizing Folders and audio
              transcripts.
            </p>
          </div>
          <Button type="button" onClick={() => setIsCreateDialogOpen(true)}>
            <Plus />
            New Project
          </Button>
        </section>
      ) : (
        <section
          aria-label="Projects list"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {projects.map((project) => (
            <Card
              key={project.id}
              className="hover:border-foreground/25 cursor-pointer justify-between transition-colors"
              onClick={() => navigate(`/projects/${project.id}`)}
            >
              <CardHeader>
                <CardTitle>
                  <h2 className="truncate text-lg font-semibold">
                    <Link
                      to={`/projects/${project.id}`}
                      onClick={(event) => event.stopPropagation()}
                      className="outline-none hover:underline focus-visible:underline"
                    >
                      {project.name}
                    </Link>
                  </h2>
                </CardTitle>
                {project.description ? (
                  <CardDescription className="line-clamp-3">
                    {project.description}
                  </CardDescription>
                ) : null}
              </CardHeader>
              <CardContent>
                <div className="text-muted-foreground flex flex-wrap items-center gap-4 text-sm">
                  <div className="flex items-center gap-1.5">
                    <Folder className="size-4" aria-hidden="true" />
                    <span>{formatFolderCount(project.folder_count)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <FileAudio className="size-4" aria-hidden="true" />
                    <span>{formatItemCount(project.item_count)}</span>
                  </div>
                </div>
              </CardContent>
              <CardFooter
                className="justify-end gap-2"
                onClick={(event) => event.stopPropagation()}
              >
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${project.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setEditingProject(project);
                  }}
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Delete ${project.name}`}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={(event) => {
                    event.stopPropagation();
                    setDeleteErrorMessage(null);
                    deleteMutation.reset();
                    setDeletingProject(project);
                  }}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </CardFooter>
            </Card>
          ))}
        </section>
      )}
      <CreateProjectDialog
        open={isCreateDialogOpen}
        onOpenChange={setIsCreateDialogOpen}
      />
      <EditProjectDialog
        project={editingProject}
        open={editingProject !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditingProject(null);
          }
        }}
      />
      <DeleteConfirmDialog
        open={deletingProject !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingProject(null);
            setDeleteErrorMessage(null);
            deleteMutation.reset();
          }
        }}
        entityLabel="Project"
        targetName={deletingProject?.name ?? ""}
        isPending={deleteMutation.isPending}
        errorMessage={deleteErrorMessage}
        onConfirm={() => {
          if (deletingProject) {
            setDeleteErrorMessage(null);
            deleteMutation.mutate(deletingProject.id);
          }
        }}
      />
    </main>
  );
}
