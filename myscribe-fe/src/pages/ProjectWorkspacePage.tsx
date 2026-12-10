import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  FileAudio,
  Folder as FolderIcon,
  FolderOpen,
  Pencil,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { CreateFolderDialog } from "@/components/CreateFolderDialog";
import { EditProjectDialog } from "@/components/EditProjectDialog";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import {
  listProjectFolders,
  projectFoldersQueryKey,
  sortFoldersAlphabetically,
} from "@/lib/folders";
import { getProject, projectQueryKey } from "@/lib/projects";

export function ProjectWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [isEditProjectOpen, setIsEditProjectOpen] = useState(false);
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);

  const projectQuery = useQuery({
    queryKey: projectQueryKey(projectId ?? ""),
    queryFn: () => getProject(projectId ?? ""),
    enabled: Boolean(projectId),
  });

  const foldersQuery = useQuery({
    queryKey: projectFoldersQueryKey(projectId ?? ""),
    queryFn: () => listProjectFolders(projectId ?? ""),
    enabled: Boolean(projectId) && projectQuery.isSuccess,
  });

  if (!projectId) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
        <h1 className="text-2xl font-semibold tracking-tight">
          Project not found
        </h1>
        <p className="text-muted-foreground text-sm">
          The Project you are looking for does not exist or may have been
          deleted.
        </p>
        <Button asChild variant="outline">
          <Link to="/">Back to Projects</Link>
        </Button>
      </main>
    );
  }

  if (projectQuery.isLoading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-6 py-16">
        <p className="text-muted-foreground text-sm">Loading Project...</p>
      </main>
    );
  }

  if (projectQuery.isError) {
    const isNotFound =
      projectQuery.error instanceof ApiError &&
      projectQuery.error.status === 404;

    if (isNotFound) {
      return (
        <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
          <h1 className="text-2xl font-semibold tracking-tight">
            Project not found
          </h1>
          <p className="text-muted-foreground text-sm">
            The Project you are looking for does not exist or may have been
            deleted.
          </p>
          <Button asChild variant="outline">
            <Link to="/">Back to Projects</Link>
          </Button>
        </main>
      );
    }

    return (
      <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/5 text-destructive w-full rounded-lg border p-4 text-sm"
        >
          {projectQuery.error.message}
        </div>
        <Button asChild variant="outline">
          <Link to="/">Back to Projects</Link>
        </Button>
      </main>
    );
  }

  const project = projectQuery.data;
  if (!project) {
    return null;
  }

  const allFolders = foldersQuery.data ?? [];
  const rootFolders = sortFoldersAlphabetically(
    allFolders.filter((folder) => folder.parent_id === null),
  );

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside
        aria-label="Project sidebar"
        className="bg-muted/30 flex w-full shrink-0 flex-col gap-6 border-b p-5 md:w-72 md:border-r md:border-b-0"
      >
        <div>
          <Link
            to="/"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm font-medium transition-colors"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to Projects
          </Link>
        </div>

        <div className="space-y-2 border-b pb-5">
          <div className="flex items-start justify-between gap-2">
            <h1 className="truncate text-lg font-semibold tracking-tight">
              {project.name}
            </h1>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Edit Project"
              onClick={() => setIsEditProjectOpen(true)}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </Button>
          </div>
          {project.description ? (
            <p className="text-muted-foreground text-sm">
              {project.description}
            </p>
          ) : null}
        </div>

        <nav aria-label="Folder tree" className="flex flex-1 flex-col gap-1">
          <Link
            to={`/projects/${project.id}`}
            aria-current="page"
            className="bg-accent text-accent-foreground flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium"
          >
            <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{project.name}</span>
          </Link>

          {rootFolders.length > 0 ? (
            <ul className="mt-1 space-y-0.5 pl-3">
              {rootFolders.map((folder) => (
                <li key={folder.id}>
                  <div className="text-muted-foreground hover:bg-accent/60 hover:text-foreground flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors">
                    <FolderIcon
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{folder.name}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </nav>
      </aside>

      <main className="flex flex-1 flex-col gap-8 p-6 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <nav aria-label="Breadcrumb">
            <ol className="flex items-center gap-2 text-sm">
              <li>
                <span className="text-foreground text-xl font-semibold tracking-tight">
                  {project.name}
                </span>
              </li>
            </ol>
          </nav>
          <Button type="button" onClick={() => setIsCreateFolderOpen(true)}>
            <Plus />
            New Folder
          </Button>
        </header>

        <section aria-labelledby="folders-heading" className="space-y-4">
          <h2
            id="folders-heading"
            className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
          >
            Folders
          </h2>

          {foldersQuery.isLoading ? (
            <p className="text-muted-foreground text-sm">Loading Folders...</p>
          ) : foldersQuery.isError ? (
            <div
              role="alert"
              className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
            >
              {foldersQuery.error.message}
            </div>
          ) : rootFolders.length === 0 ? (
            <div className="rounded-lg border border-dashed px-6 py-10 text-center">
              <p className="text-muted-foreground text-sm">
                No Folders yet. Create a Folder to organize this Project.
              </p>
            </div>
          ) : (
            <ul
              aria-label="Folders"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {rootFolders.map((folder) => (
                <li
                  key={folder.id}
                  className="bg-card hover:bg-accent/40 flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium transition-colors"
                >
                  <FolderIcon
                    className="text-muted-foreground size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{folder.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="items-heading" className="space-y-4">
          <h2
            id="items-heading"
            className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
          >
            Items
          </h2>
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
            <FileAudio
              className="text-muted-foreground size-6"
              aria-hidden="true"
            />
            <p className="text-sm font-medium">No Items yet</p>
            <p className="text-muted-foreground max-w-md text-sm">
              Audio sources and transcripts for this Project will appear here
              once Items are supported.
            </p>
          </div>
        </section>
      </main>

      <EditProjectDialog
        project={project}
        open={isEditProjectOpen}
        onOpenChange={setIsEditProjectOpen}
      />

      <CreateFolderDialog
        projectId={project.id}
        parentId={null}
        open={isCreateFolderOpen}
        onOpenChange={setIsCreateFolderOpen}
      />
    </div>
  );
}
