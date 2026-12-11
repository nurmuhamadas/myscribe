import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  FileAudio,
  FileDown,
  Folder as FolderIcon,
  FolderInput,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { CreateFolderDialog } from "@/components/CreateFolderDialog";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { ExportTranscriptDialog } from "@/components/ExportTranscriptDialog";
import { MoveFolderDialog } from "@/components/MoveFolderDialog";
import {
  ProjectWorkspaceLayout,
  WorkspaceNotFound,
  type WorkspaceBreadcrumbItem,
} from "@/components/ProjectWorkspaceLayout";
import { RenameFolderDialog } from "@/components/RenameFolderDialog";
import { RenameItemDialog } from "@/components/RenameItemDialog";
import { UploadItemDialog } from "@/components/UploadItemDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isNotFoundError } from "@/lib/api";
import {
  collectFolderSubtreeIds,
  deleteFolder,
  folderQueryKey,
  foldersQueryKeyPrefix,
  getFolder,
  listProjectFolders,
  projectFoldersQueryKey,
  type Folder,
} from "@/lib/folders";
import {
  deleteItem,
  downloadItemAudio,
  formatItemDuration,
  formatItemStatus,
  formatItemUploadedAt,
  hasActiveItems,
  ITEMS_POLL_INTERVAL_MS,
  itemQueryKey,
  itemStatusBadgeVariant,
  listProjectItems,
  projectItemsQueryKey,
  retryItem,
  type Item,
  type ItemStatus,
} from "@/lib/items";
import { sortByNameAlphabetically } from "@/lib/naming";
import { getProject, projectQueryKey, projectsQueryKey } from "@/lib/projects";

export function ProjectWorkspacePage() {
  const { projectId, folderId } = useParams<{
    projectId: string;
    folderId?: string;
  }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<Folder | null>(null);
  const [renamingItem, setRenamingItem] = useState<Item | null>(null);
  const [exportingItem, setExportingItem] = useState<Item | null>(null);
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(
    null,
  );
  const [itemActionErrorMessage, setItemActionErrorMessage] = useState<
    string | null
  >(null);
  const [movingFolder, setMovingFolder] = useState<Folder | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<Folder | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(
    null,
  );
  const [deletingItem, setDeletingItem] = useState<Item | null>(null);
  const [deleteItemErrorMessage, setDeleteItemErrorMessage] = useState<
    string | null
  >(null);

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

      const cachedFolders =
        queryClient.getQueryData<Folder[]>(
          projectFoldersQueryKey(deleted.project_id),
        ) ?? [];
      for (const removedId of collectFolderSubtreeIds(
        cachedFolders,
        deleted.id,
      )) {
        queryClient.removeQueries({ queryKey: folderQueryKey(removedId) });
      }

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectFoldersQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({
          queryKey: foldersQueryKeyPrefix,
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectsQueryKey,
        }),
      ]);
    },
    onError: (error) => {
      setDeleteErrorMessage(
        error instanceof Error ? error.message : "Failed to delete Folder.",
      );
    },
  });

  const retryItemMutation = useMutation({
    mutationFn: (target: Item) => retryItem(target.id),
    onMutate: () => {
      setItemActionErrorMessage(null);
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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listKey }),
        queryClient.invalidateQueries({ queryKey: itemQueryKey(retried.id) }),
      ]);
    },
    onError: (error) => {
      setItemActionErrorMessage(
        error instanceof Error ? error.message : "Failed to retry Item.",
      );
    },
  });

  function openDeleteDialog(target: Folder) {
    setDeleteErrorMessage(null);
    deleteFolderMutation.reset();
    setDeletingFolder(target);
  }

  const deleteItemMutation = useMutation({
    mutationFn: (target: Item) => deleteItem(target.id),
    onSuccess: async (_data, deleted) => {
      setDeletingItem(null);
      setDeleteItemErrorMessage(null);

      queryClient.removeQueries({ queryKey: itemQueryKey(deleted.id) });

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectItemsQueryKey(deleted.project_id, deleted.folder_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(deleted.project_id),
        }),
        queryClient.invalidateQueries({
          queryKey: projectsQueryKey,
        }),
      ]);
    },
    onError: (error) => {
      setDeleteItemErrorMessage(
        error instanceof Error ? error.message : "Failed to delete Item.",
      );
    },
  });

  function openDeleteItemDialog(target: Item) {
    setDeleteItemErrorMessage(null);
    deleteItemMutation.reset();
    setDeletingItem(target);
  }

  async function handleDownloadItemAudio(item: Item) {
    setItemActionErrorMessage(null);
    setDownloadingItemId(item.id);
    try {
      await downloadItemAudio(item);
    } catch (error) {
      setItemActionErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to download Audio Source.",
      );
    } finally {
      setDownloadingItemId((current) => (current === item.id ? null : current));
    }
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

  const isDeletingCurrentFolder =
    Boolean(folderId) &&
    deleteFolderMutation.isSuccess &&
    deleteFolderMutation.variables?.id === folderId;

  const folderDetailQuery = useQuery({
    queryKey: folderQueryKey(folderId ?? ""),
    queryFn: () => getFolder(folderId ?? ""),
    enabled:
      Boolean(projectId && folderId) &&
      projectQuery.isSuccess &&
      !isDeletingCurrentFolder,
  });

  const isFolderReadyForItems =
    !folderId ||
    (folderDetailQuery.isSuccess &&
      folderDetailQuery.data.project_id === projectQuery.data?.id);

  const itemsQuery = useQuery({
    queryKey: projectItemsQueryKey(projectId ?? "", folderId ?? null),
    queryFn: () => listProjectItems(projectId ?? "", folderId ?? null),
    enabled:
      Boolean(projectId) && projectQuery.isSuccess && isFolderReadyForItems,
    refetchInterval: (query) =>
      hasActiveItems(query.state.data) ? ITEMS_POLL_INTERVAL_MS : false,
  });

  const previousItemStatusesRef = useRef<Map<string, ItemStatus>>(new Map());

  useEffect(() => {
    const items = itemsQuery.data;
    if (!items) {
      return;
    }
    const previousStatuses = previousItemStatusesRef.current;
    for (const item of items) {
      const previousStatus = previousStatuses.get(item.id);
      if (
        previousStatus !== undefined &&
        previousStatus !== "completed" &&
        item.status === "completed"
      ) {
        void queryClient.invalidateQueries({
          queryKey: itemQueryKey(item.id),
        });
      }
    }
    previousItemStatusesRef.current = new Map(
      items.map((item) => [item.id, item.status]),
    );
  }, [itemsQuery.data, queryClient]);

  if (!projectId) {
    return (
      <WorkspaceNotFound
        title="Project not found"
        description="The Project you are looking for does not exist or may have been deleted."
      />
    );
  }

  if (projectQuery.isLoading) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 items-center justify-center px-6 py-16">
        <p className="text-muted-foreground text-sm">Loading Project...</p>
      </main>
    );
  }

  if (projectQuery.isError) {
    if (isNotFoundError(projectQuery.error)) {
      return (
        <WorkspaceNotFound
          title="Project not found"
          description="The Project you are looking for does not exist or may have been deleted."
        />
      );
    }

    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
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
    ((folderDetailQuery.isError && isNotFoundError(folderDetailQuery.error)) ||
      (folderDetailQuery.isSuccess &&
        folderDetailQuery.data.project_id !== project.id));

  if (isFolderNotFound) {
    return (
      <WorkspaceNotFound
        title="Folder not found"
        description="The Folder you are looking for does not exist in this Project or may have been deleted."
      />
    );
  }

  const allFolders = foldersQuery.data ?? [];
  const rootFolders = sortByNameAlphabetically(
    allFolders.filter((folder) => folder.parent_id === null),
  );
  const currentFolder = folderId ? folderDetailQuery.data : undefined;
  const displayedFolders = folderId
    ? sortByNameAlphabetically(currentFolder?.folders ?? [])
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

  const breadcrumbs: WorkspaceBreadcrumbItem[] =
    folderId && currentFolder
      ? [
          { label: project.name, to: `/projects/${project.id}` },
          ...currentFolder.breadcrumbs.map((crumb, index) => ({
            label: crumb.name,
            to:
              index === currentFolder.breadcrumbs.length - 1
                ? undefined
                : `/projects/${project.id}/folders/${crumb.id}`,
          })),
        ]
      : [{ label: project.name }];

  const headerActions = (
    <>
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
      <Button
        type="button"
        variant="outline"
        onClick={() => setIsCreateFolderOpen(true)}
      >
        <Plus />
        New Folder
      </Button>
      <Button type="button" onClick={() => setIsUploadOpen(true)}>
        <Upload className="size-4" aria-hidden="true" />
        Upload
      </Button>
    </>
  );

  return (
    <ProjectWorkspaceLayout
      project={project}
      folders={allFolders}
      activeFolderId={folderId ?? null}
      breadcrumbs={breadcrumbs}
      headerActions={headerActions}
    >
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
        {itemActionErrorMessage ? (
          <div
            role="alert"
            className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
          >
            {itemActionErrorMessage}
          </div>
        ) : null}
        {itemsQuery.isLoading ? (
          <p className="text-muted-foreground text-sm">Loading Items...</p>
        ) : itemsQuery.isError ? (
          <div
            role="alert"
            className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
          >
            {itemsQuery.error.message}
          </div>
        ) : (itemsQuery.data ?? []).length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
            <FileAudio
              className="text-muted-foreground size-6"
              aria-hidden="true"
            />
            <p className="text-sm font-medium">No Items yet</p>
            <p className="text-muted-foreground max-w-md text-sm">
              {folderId
                ? "Upload an Audio Source to create your first Item in this Folder."
                : "Upload an Audio Source to create your first Item in this Project."}
            </p>
          </div>
        ) : (
          <div className="rounded-lg border">
            <Table aria-label="Items">
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Uploaded</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(itemsQuery.data ?? []).map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-xs font-medium">
                      <Link
                        to={`/projects/${project.id}/items/${item.id}`}
                        className="flex items-center gap-2.5 hover:underline"
                      >
                        <FileAudio
                          className="text-muted-foreground size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.name}</span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatItemUploadedAt(item.created_at)}
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {formatItemDuration(item.duration_seconds)}
                    </TableCell>
                    <TableCell>
                      {item.status === "transcribing" ? (
                        <div className="flex flex-col gap-1.5">
                          <Badge variant={itemStatusBadgeVariant(item.status)}>
                            {formatItemStatus(item)}
                          </Badge>
                          <Progress
                            value={item.progress}
                            aria-label={`Transcription progress for ${item.name}`}
                            className="h-1.5 w-28"
                          />
                        </div>
                      ) : (
                        <Badge
                          variant={itemStatusBadgeVariant(item.status)}
                          title={
                            item.status === "failed" && item.error_message
                              ? item.error_message
                              : undefined
                          }
                        >
                          {formatItemStatus(item)}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        {item.status === "failed" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 shrink-0"
                            aria-label={`Retry ${item.name}`}
                            title="Retry"
                            disabled={
                              retryItemMutation.isPending &&
                              retryItemMutation.variables?.id === item.id
                            }
                            onClick={() => {
                              retryItemMutation.mutate(item);
                            }}
                          >
                            <RotateCcw
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0"
                          aria-label={`Export Transcript for ${item.name}`}
                          title="Export Transcript"
                          disabled={item.status !== "completed"}
                          onClick={() => setExportingItem(item)}
                        >
                          <FileDown className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0"
                          aria-label={`Download Audio for ${item.name}`}
                          title="Download Audio"
                          disabled={downloadingItemId === item.id}
                          onClick={() => {
                            void handleDownloadItemAudio(item);
                          }}
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0"
                          aria-label={`Rename ${item.name}`}
                          title="Rename"
                          onClick={() => setRenamingItem(item)}
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${item.name}`}
                          title="Delete"
                          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive size-8 shrink-0"
                          onClick={() => openDeleteItemDialog(item)}
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <CreateFolderDialog
        projectId={project.id}
        parentId={folderId ?? null}
        open={isCreateFolderOpen}
        onOpenChange={setIsCreateFolderOpen}
      />

      <UploadItemDialog
        projectId={project.id}
        folderId={folderId ?? null}
        open={isUploadOpen}
        onOpenChange={setIsUploadOpen}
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

      <ExportTranscriptDialog
        item={exportingItem}
        open={exportingItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setExportingItem(null);
          }
        }}
      />

      <RenameItemDialog
        projectId={project.id}
        item={renamingItem}
        open={renamingItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenamingItem(null);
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

      <DeleteConfirmDialog
        open={deletingItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingItem(null);
            setDeleteItemErrorMessage(null);
            deleteItemMutation.reset();
          }
        }}
        entityLabel="Item"
        targetName={deletingItem?.name ?? ""}
        warningText="Its Audio Source and Transcript will be permanently deleted. This action cannot be undone."
        isPending={deleteItemMutation.isPending}
        errorMessage={deleteItemErrorMessage}
        onConfirm={() => {
          if (deletingItem) {
            setDeleteItemErrorMessage(null);
            deleteItemMutation.mutate(deletingItem);
          }
        }}
      />
    </ProjectWorkspaceLayout>
  );
}
