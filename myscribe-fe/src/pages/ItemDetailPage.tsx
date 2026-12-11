import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  Download,
  FileAudio,
  FileDown,
  Globe,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { ExportTranscriptDialog } from "@/components/ExportTranscriptDialog";
import {
  ProjectWorkspaceLayout,
  WorkspaceNotFound,
  type WorkspaceBreadcrumbItem,
} from "@/components/ProjectWorkspaceLayout";
import { RenameItemDialog } from "@/components/RenameItemDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { isNotFoundError } from "@/lib/api";
import { listProjectFolders, projectFoldersQueryKey } from "@/lib/folders";
import {
  deleteItem,
  downloadItemAudio,
  formatItemDuration,
  formatItemLanguage,
  formatItemStatus,
  formatItemUploadedAt,
  formatSegmentTimestamp,
  getItem,
  isItemActiveStatus,
  ITEMS_POLL_INTERVAL_MS,
  itemQueryKey,
  itemStatusBadgeVariant,
  projectItemsQueryKey,
  retryItem,
  updateItemTranscript,
  type Item,
  type ItemDetail,
  type TranscriptSegment,
} from "@/lib/items";
import { getProject, projectQueryKey, projectsQueryKey } from "@/lib/projects";

function areSegmentsEqual(
  draftSegments: readonly TranscriptSegment[],
  savedSegments: readonly TranscriptSegment[],
): boolean {
  if (draftSegments.length !== savedSegments.length) {
    return false;
  }
  return draftSegments.every(
    (segment, index) =>
      segment.id === savedSegments[index].id &&
      segment.text === savedSegments[index].text,
  );
}

function TranscriptEditor({
  item,
  draftSegments,
  isDirty,
  isSaving,
  saveErrorMessage,
  onChangeSegmentText,
  onRemoveSegment,
  onSave,
  onCancel,
}: {
  item: ItemDetail;
  draftSegments: TranscriptSegment[];
  isDirty: boolean;
  isSaving: boolean;
  saveErrorMessage: string | null;
  onChangeSegmentText: (segmentId: string, text: string) => void;
  onRemoveSegment: (segmentId: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  if (item.status === "queued") {
    return (
      <p className="text-muted-foreground text-sm">
        Waiting in line for transcription. The Transcript will appear here once
        it is ready.
      </p>
    );
  }

  if (item.status === "transcribing") {
    return (
      <div className="space-y-2">
        <Progress
          value={item.progress}
          aria-label={`Transcription progress for ${item.name}`}
          className="h-2 w-full max-w-md"
        />
        <p className="text-muted-foreground text-sm">
          Transcribing the Audio Source. The Transcript will appear here once it
          is ready.
        </p>
      </div>
    );
  }

  if (item.status === "failed") {
    return (
      <div
        role="alert"
        className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
      >
        <p className="font-medium">Transcription failed.</p>
        {item.error_message ? <p>{item.error_message}</p> : null}
      </div>
    );
  }

  const controls = isDirty ? (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isSaving}
        onClick={onCancel}
      >
        Cancel
      </Button>
      <Button type="button" size="sm" disabled={isSaving} onClick={onSave}>
        {isSaving ? "Saving..." : "Save Changes"}
      </Button>
    </div>
  ) : null;

  if (item.segments.length === 0 && !isDirty) {
    return (
      <div className="rounded-lg border border-dashed px-6 py-10 text-center">
        <p className="text-muted-foreground text-sm">
          No speech was detected in this Audio Source, so the Transcript is
          empty.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {controls}

      {saveErrorMessage ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm"
        >
          {saveErrorMessage}
        </div>
      ) : null}

      {draftSegments.length === 0 ? (
        <div className="rounded-lg border border-dashed px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">
            All Segments have been removed. Click Save Changes to clear the
            Transcript, or Cancel to restore them.
          </p>
        </div>
      ) : (
        <ol aria-label="Transcript" className="divide-y rounded-lg border">
          {draftSegments.map((segment, index) => {
            const timestamp = formatSegmentTimestamp(segment.start_time);
            return (
              <li
                key={segment.id}
                className="flex items-start gap-4 px-4 py-3 text-sm"
              >
                <time
                  dateTime={`PT${segment.start_time}S`}
                  className="text-muted-foreground w-20 shrink-0 pt-2 font-mono tabular-nums"
                >
                  {timestamp}
                </time>
                <Textarea
                  value={segment.text}
                  onChange={(event) =>
                    onChangeSegmentText(segment.id, event.target.value)
                  }
                  aria-label={`Segment ${index + 1} text at ${timestamp}`}
                  rows={2}
                  disabled={isSaving}
                  className="min-h-[2.75rem] min-w-0 flex-1 resize-y leading-relaxed"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove segment ${index + 1}`}
                  disabled={isSaving}
                  onClick={() => onRemoveSegment(segment.id)}
                  className="text-muted-foreground hover:text-destructive shrink-0"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function ItemDetailPage() {
  const { projectId, itemId } = useParams<{
    projectId: string;
    itemId: string;
  }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [actionErrorMessage, setActionErrorMessage] = useState<string | null>(
    null,
  );
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(
    null,
  );
  const [draftSegments, setDraftSegments] = useState<TranscriptSegment[]>([]);
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);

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

  const itemDetailQuery = useQuery({
    queryKey: itemQueryKey(itemId ?? ""),
    queryFn: () => getItem(itemId ?? ""),
    enabled: Boolean(projectId && itemId) && projectQuery.isSuccess,
    refetchInterval: (query) =>
      query.state.data && isItemActiveStatus(query.state.data.status)
        ? ITEMS_POLL_INTERVAL_MS
        : false,
  });

  const savedSegments = itemDetailQuery.data?.segments ?? [];
  useEffect(() => {
    if (itemDetailQuery.data) {
      setDraftSegments(itemDetailQuery.data.segments);
      setSaveErrorMessage(null);
    }
  }, [itemDetailQuery.data]);

  const isTranscriptDirty =
    itemDetailQuery.data?.status === "completed" &&
    !areSegmentsEqual(draftSegments, savedSegments);

  const saveTranscriptMutation = useMutation({
    mutationFn: ({
      targetItemId,
      segments,
    }: {
      targetItemId: string;
      segments: TranscriptSegment[];
    }) =>
      updateItemTranscript(targetItemId, {
        segments: segments.map(({ id, text }) => ({ id, text })),
      }),
    onMutate: () => {
      setSaveErrorMessage(null);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<ItemDetail>(itemQueryKey(updated.id), updated);
      setDraftSegments(updated.segments);
      setSaveErrorMessage(null);
    },
    onError: (error) => {
      setSaveErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save Transcript changes.",
      );
    },
  });

  const retryItemMutation = useMutation({
    mutationFn: (target: Item) => retryItem(target.id),
    onMutate: () => {
      setActionErrorMessage(null);
    },
    onSuccess: async (retried) => {
      queryClient.setQueryData<ItemDetail>(
        itemQueryKey(retried.id),
        (current) =>
          current ? { ...current, ...retried, segments: [] } : current,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: itemQueryKey(retried.id) }),
        queryClient.invalidateQueries({
          queryKey: projectItemsQueryKey(retried.project_id, retried.folder_id),
        }),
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
      setIsDeleteOpen(false);
      setDeleteErrorMessage(null);

      const destination = deleted.folder_id
        ? `/projects/${deleted.project_id}/folders/${deleted.folder_id}`
        : `/projects/${deleted.project_id}`;
      navigate(destination, { replace: true });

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

  async function handleDownloadAudio(item: Item) {
    setActionErrorMessage(null);
    setIsDownloading(true);
    try {
      await downloadItemAudio(item);
    } catch (error) {
      setActionErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to download Audio Source.",
      );
    } finally {
      setIsDownloading(false);
    }
  }

  if (!projectId || !itemId) {
    return (
      <WorkspaceNotFound
        title="Item not found"
        description="The Item you are looking for does not exist or may have been deleted."
      />
    );
  }

  if (projectQuery.isLoading || itemDetailQuery.isLoading) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 items-center justify-center px-6 py-16">
        <p className="text-muted-foreground text-sm">Loading Item...</p>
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

  const isItemNotFound =
    (itemDetailQuery.isError && isNotFoundError(itemDetailQuery.error)) ||
    (itemDetailQuery.isSuccess &&
      itemDetailQuery.data.project_id !== project.id);

  if (isItemNotFound) {
    return (
      <WorkspaceNotFound
        title="Item not found"
        description="The Item you are looking for does not exist in this Project or may have been deleted."
      />
    );
  }

  if (itemDetailQuery.isError) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/5 text-destructive w-full rounded-lg border p-4 text-sm"
        >
          {itemDetailQuery.error.message}
        </div>
        <Button asChild variant="outline">
          <Link to="/">Back to Projects</Link>
        </Button>
      </main>
    );
  }

  const item = itemDetailQuery.data;
  if (!item) {
    return null;
  }

  const allFolders = foldersQuery.data ?? [];

  const breadcrumbs: WorkspaceBreadcrumbItem[] = [
    { label: project.name, to: `/projects/${project.id}` },
    ...item.breadcrumbs.map((crumb) => ({
      label: crumb.name,
      to: `/projects/${project.id}/folders/${crumb.id}`,
    })),
    { label: item.name },
  ];

  const headerActions = (
    <>
      {item.status === "failed" ? (
        <Button
          type="button"
          variant="outline"
          disabled={retryItemMutation.isPending}
          onClick={() => retryItemMutation.mutate(item)}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Retry
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={item.status !== "completed" || isTranscriptDirty}
        title={
          isTranscriptDirty
            ? "Save or cancel Transcript changes before exporting."
            : "Export Transcript"
        }
        onClick={() => setIsExportOpen(true)}
      >
        <FileDown className="size-4" aria-hidden="true" />
        Export Transcript
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={isDownloading}
        onClick={() => {
          void handleDownloadAudio(item);
        }}
      >
        <Download className="size-4" aria-hidden="true" />
        Download Audio
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => setIsRenameOpen(true)}
      >
        <Pencil className="size-4" aria-hidden="true" />
        Rename
      </Button>
      <Button
        type="button"
        variant="outline"
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          setDeleteErrorMessage(null);
          deleteItemMutation.reset();
          setIsDeleteOpen(true);
        }}
      >
        <Trash2 className="size-4" aria-hidden="true" />
        Delete
      </Button>
    </>
  );

  return (
    <ProjectWorkspaceLayout
      project={project}
      folders={allFolders}
      activeFolderId={item.folder_id}
      breadcrumbs={breadcrumbs}
      headerActions={headerActions}
    >
      <section aria-labelledby="item-title" className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <FileAudio
            className="text-muted-foreground size-5 shrink-0"
            aria-hidden="true"
          />
          <h2 id="item-title" className="text-2xl font-semibold tracking-tight">
            {item.name}
          </h2>
          <Badge variant={itemStatusBadgeVariant(item.status)}>
            {formatItemStatus(item)}
          </Badge>
        </div>

        <dl className="text-muted-foreground flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex items-center gap-1.5">
            <dt className="sr-only">Uploaded</dt>
            <dd>Uploaded {formatItemUploadedAt(item.created_at)}</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            <dt className="sr-only">Duration</dt>
            <dd className="tabular-nums">
              {formatItemDuration(item.duration_seconds)}
            </dd>
          </div>
          <div className="flex items-center gap-1.5">
            <Globe className="size-3.5 shrink-0" aria-hidden="true" />
            <dt className="sr-only">Language</dt>
            <dd>{formatItemLanguage(item.language)}</dd>
          </div>
        </dl>

        {isTranscriptDirty ? (
          <p className="text-muted-foreground text-xs">
            Save or cancel Transcript changes before exporting.
          </p>
        ) : null}

        {actionErrorMessage ? (
          <div
            role="alert"
            className="border-destructive/50 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
          >
            {actionErrorMessage}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="transcript-heading" className="space-y-4">
        <h2
          id="transcript-heading"
          className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
        >
          Transcript
        </h2>
        <TranscriptEditor
          item={item}
          draftSegments={draftSegments}
          isDirty={isTranscriptDirty}
          isSaving={saveTranscriptMutation.isPending}
          saveErrorMessage={saveErrorMessage}
          onChangeSegmentText={(segmentId, text) => {
            setDraftSegments((current) =>
              current.map((segment) =>
                segment.id === segmentId ? { ...segment, text } : segment,
              ),
            );
          }}
          onRemoveSegment={(segmentId) => {
            setDraftSegments((current) =>
              current.filter((segment) => segment.id !== segmentId),
            );
          }}
          onSave={() => {
            saveTranscriptMutation.mutate({
              targetItemId: item.id,
              segments: draftSegments,
            });
          }}
          onCancel={() => {
            setDraftSegments(item.segments);
            setSaveErrorMessage(null);
          }}
        />
      </section>

      <RenameItemDialog
        projectId={project.id}
        item={item}
        open={isRenameOpen}
        onOpenChange={setIsRenameOpen}
      />

      <ExportTranscriptDialog
        item={item}
        open={isExportOpen}
        onOpenChange={setIsExportOpen}
      />

      <DeleteConfirmDialog
        open={isDeleteOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsDeleteOpen(false);
            setDeleteErrorMessage(null);
            deleteItemMutation.reset();
          }
        }}
        entityLabel="Item"
        targetName={item.name}
        warningText="Its Audio Source and Transcript will be permanently deleted. This action cannot be undone."
        isPending={deleteItemMutation.isPending}
        errorMessage={deleteErrorMessage}
        onConfirm={() => {
          setDeleteErrorMessage(null);
          deleteItemMutation.mutate(item);
        }}
      />
    </ProjectWorkspaceLayout>
  );
}
