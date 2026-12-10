import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  FileAudio,
  Folder as FolderIcon,
  FolderInput,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { Fragment, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { CreateFolderDialog } from "@/components/CreateFolderDialog";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { EditProjectDialog } from "@/components/EditProjectDialog";
import { FolderTree } from "@/components/FolderTree";
import { MoveFolderDialog } from "@/components/MoveFolderDialog";
import { RenameFolderDialog } from "@/components/RenameFolderDialog";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import {
  deleteFolder,
  folderQueryKey,
  getFolder,
  listProjectFolders,
  projectFoldersQueryKey,
  sortFoldersAlphabetically,
  type Folder,
} from "@/lib/folders";
import { getProject, projectQueryKey, projectsQueryKey } from "@/lib/projects";

export function ProjectWorkspacePage() {
  const { projectId, folderId } = useParams<{
    projectId: string;
    folderId?: string;
  }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isEditProjectOpen, setIsEditProjectOpen] = useState(false);
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<Folder | null>(null);
  const [movingFolder, setMovingFolder] = useState<Folder | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<Folder | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(
    null,
  );

  const deleteFolderMutation = useMutation({
    mutationFn: (target: Folder) => deleteFolder(target.id),
    onSuccess: async (_data, deleted) => {
      setDeletingFolder(null);
      setDeleteErrorMessage(null);

      if (deleted.id === folderId) {
        const destination = deleted.parent_id
          ? `/projects/${deleted.project_id}/folders/${deleted.parent_id}`
          : `/projects/${deleted.project_id}`;
        navigate(destination, { replace: true });
      }

      queryClient.removeQueries({ queryKey: folderQueryKey(deleted.id) });

      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: projectFoldersQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectsQueryKey,
        }),
      ];

      if (deleted.parent_id) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: folderQueryKey(deleted.parent_id),
          }),
        );
      }

      await Promise.all(invalidations);
    },
    onError: (error) => {
      setDeleteErrorMessage(
        error instanceof Error ? error.message : "Failed to delete Folder.",
      );
    },
  });

  function openDeleteDialog(target: Folder) {
    setDeleteErrorMessage(null);
    deleteFolderMutation.reset();
    setDeletingFolder(target);
  }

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

  const folderDetailQuery = useQuery({
    queryKey: folderQueryKey(folderId ?? ""),
    queryFn: () => getFolder(folderId ?? ""),
    enabled: Boolean(projectId && folderId) && projectQuery.isSuccess,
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

  const isFolderNotFound =
    Boolean(folderId) &&
    ((folderDetailQuery.isError &&
      folderDetailQuery.error instanceof ApiError &&
      folderDetailQuery.error.status === 404) ||
      (folderDetailQuery.isSuccess &&
        folderDetailQuery.data.project_id !== project.id));

  if (isFolderNotFound) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
        <h1 className="text-2xl font-semibold tracking-tight">
          Folder not found
        </h1>
        <p className="text-muted-foreground text-sm">
          The Folder you are looking for does not exist in this Project or may
          have been deleted.
        </p>
        <Button asChild variant="outline">
          <Link to="/">Back to Projects</Link>
        </Button>
      </main>
    );
  }

  const allFolders = foldersQuery.data ?? [];
  const rootFolders = sortFoldersAlphabetically(
    allFolders.filter((folder) => folder.parent_id === null),
  );
  const currentFolder = folderId ? folderDetailQuery.data : undefined;
  const displayedFolders = folderId
    ? sortFoldersAlphabetically(currentFolder?.folders ?? [])
    : rootFolders;
  const isFoldersLoading = folderId
    ? folderDetailQuery.isLoading
    : foldersQuery.isLoading;
  const foldersError = folderId
    ? folderDetailQuery.isError
      ? folderDetailQuery.error
      : null
    : foldersQuery.isError
      ? foldersQuery.error
      : null;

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

        <FolderTree
          projectId={project.id}
          projectName={project.name}
          folders={allFolders}
          activeFolderId={folderId ?? null}
        />
      </aside>

      <main className="flex flex-1 flex-col gap-8 p-6 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm">
              {folderId && currentFolder ? (
                <>
                  <li>
                    <Link
                      to={`/projects/${project.id}`}
                      className="text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {project.name}
                    </Link>
                  </li>
                  {currentFolder.breadcrumbs.map((crumb, index) => {
                    const isLast =
                      index === currentFolder.breadcrumbs.length - 1;
                    return (
                      <Fragment key={crumb.id}>
                        <li aria-hidden="true">
                          <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                        </li>
                        <li>
                          {isLast ? (
                            <span
                              aria-current="page"
                              className="text-foreground text-base font-semibold tracking-tight"
                            >
                              {crumb.name}
                            </span>
                          ) : (
                            <Link
                              to={`/projects/${project.id}/folders/${crumb.id}`}
                              className="text-muted-foreground hover:text-foreground transition-colors"
                            >
                              {crumb.name}
                            </Link>
                          )}
                        </li>
                      </Fragment>
                    );
                  })}
                </>
              ) : (
                <li>
                  <span
                    aria-current="page"
                    className="text-foreground text-xl font-semibold tracking-tight"
                  >
                    {project.name}
                  </span>
                </li>
              )}
            </ol>
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            {folderId && currentFolder ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRenamingFolder(currentFolder)}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  Rename
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMovingFolder(currentFolder)}
                >
                  <FolderInput className="size-4" aria-hidden="true" />
                  Move to…
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`Delete ${currentFolder.name}`}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => openDeleteDialog(currentFolder)}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  Delete
                </Button>
              </>
            ) : null}
            <Button type="button" onClick={() => setIsCreateFolderOpen(true)}>
              <Plus />
              New Folder
            </Button>
          </div>
        </header>

        <section aria-labelledby="folders-heading" className="space-y-4">
          <h2
            id="folders-heading"
            className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
          >
            Folders
          </h2>

          {isFoldersLoading ? (
            <p className="text-muted-foreground text-sm">Loading Folders...</p>
          ) : foldersError ? (
            <div
              role="alert"
              className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
            >
              {foldersError.message}
            </div>
          ) : displayedFolders.length === 0 ? (
            <div className="rounded-lg border border-dashed px-6 py-10 text-center">
              <p className="text-muted-foreground text-sm">
                {folderId
                  ? "No Folders yet. Create a Folder inside this Folder."
                  : "No Folders yet. Create a Folder to organize this Project."}
              </p>
            </div>
          ) : (
            <ul
              aria-label="Folders"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {displayedFolders.map((folder) => (
                <li
                  key={folder.id}
                  className="bg-card hover:bg-accent/40 flex items-center gap-1 rounded-lg border pr-1.5 transition-colors"
                >
                  <Link
                    to={`/projects/${project.id}/folders/${folder.id}`}
                    className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-sm font-medium"
                  >
                    <FolderIcon
                      className="text-muted-foreground size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{folder.name}</span>
                  </Link>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={`Rename ${folder.name}`}
                    title="Rename"
                    onClick={() => setRenamingFolder(folder)}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={`Move ${folder.name}`}
                    title="Move to…"
                    onClick={() => setMovingFolder(folder)}
                  >
                    <FolderInput className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${folder.name}`}
                    title="Delete"
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive size-8 shrink-0"
                    onClick={() => openDeleteDialog(folder)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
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
        parentId={folderId ?? null}
        open={isCreateFolderOpen}
        onOpenChange={setIsCreateFolderOpen}
      />

      <RenameFolderDialog
        projectId={project.id}
        folder={renamingFolder}
        open={renamingFolder !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenamingFolder(null);
          }
        }}
      />

      <MoveFolderDialog
        projectId={project.id}
        projectName={project.name}
        folder={movingFolder}
        folders={allFolders}
        open={movingFolder !== null}
        onOpenChange={(open) => {
          if (!open) {
            setMovingFolder(null);
          }
        }}
      />

      <DeleteConfirmDialog
        open={deletingFolder !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingFolder(null);
            setDeleteErrorMessage(null);
            deleteFolderMutation.reset();
          }
        }}
        entityLabel="Folder"
        targetName={deletingFolder?.name ?? ""}
        isPending={deleteFolderMutation.isPending}
        errorMessage={deleteErrorMessage}
        onConfirm={() => {
          if (deletingFolder) {
            setDeleteErrorMessage(null);
            deleteFolderMutation.mutate(deletingFolder);
          }
        }}
      />
    </div>
  );
}
