import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileAudio, Upload, X } from "lucide-react";
import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";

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
  ACCEPTED_AUDIO_ACCEPT,
  projectItemsQueryKey,
  uploadItem,
  type ItemLanguage,
} from "@/lib/items";
import { projectQueryKey, projectsQueryKey } from "@/lib/projects";
import { cn } from "@/lib/utils";

interface UploadItemDialogProps {
  projectId: string;
  folderId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{
  value: ItemLanguage;
  label: string;
}> = [
  { value: "id", label: "Indonesian" },
  { value: "en", label: "English" },
];

export function UploadItemDialog({
  projectId,
  folderId = null,
  open,
  onOpenChange,
}: UploadItemDialogProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [language, setLanguage] = useState<ItemLanguage>("id");
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const uploadMutation = useMutation({
    mutationFn: (payload: { file: File; language: ItemLanguage }) =>
      uploadItem(projectId, {
        file: payload.file,
        language: payload.language,
        folderId,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectItemsQueryKey(projectId, folderId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectQueryKey(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectsQueryKey,
        }),
      ]);
      resetForm();
      onOpenChange(false);
    },
    onError: (error) => {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to upload Audio Source.",
      );
    },
  });

  function resetForm() {
    setStagedFile(null);
    setLanguage("id");
    setIsDragging(false);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    uploadMutation.reset();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && uploadMutation.isPending) {
      return;
    }
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  }

  function stageFile(file: File | undefined) {
    if (!file) {
      return;
    }
    setStagedFile(file);
    setErrorMessage(null);
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    stageFile(selected);
    event.target.value = "";
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!isDragging) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (uploadMutation.isPending) {
      return;
    }
    const dropped = event.dataTransfer.files?.[0];
    stageFile(dropped);
  }

  function handleClearFile() {
    setStagedFile(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stagedFile || uploadMutation.isPending) {
      return;
    }
    setErrorMessage(null);
    uploadMutation.mutate({ file: stagedFile, language });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload Audio Source</DialogTitle>
          <DialogDescription>
            Stage an audio or video file (.mp3, .mp4, .wav, .m4a, .flac, .ogg,
            .aac, .opus, .webm) to create a new Item.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-2">
            <input
              ref={fileInputRef}
              id="audio-source-file-input"
              type="file"
              accept={ACCEPTED_AUDIO_ACCEPT}
              aria-label="Select Audio Source file"
              className="sr-only"
              disabled={uploadMutation.isPending}
              onChange={handleFileInputChange}
            />

            <div
              data-testid="upload-dropzone"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors",
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-muted-foreground/25 hover:border-muted-foreground/50",
              )}
            >
              {stagedFile ? (
                <div className="flex w-full items-center justify-between gap-3 rounded-md border bg-background px-3 py-2 text-left">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileAudio
                      className="text-muted-foreground size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {stagedFile.name}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {formatFileSize(stagedFile.size)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={uploadMutation.isPending}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Replace
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label="Clear selected file"
                      disabled={uploadMutation.isPending}
                      onClick={handleClearFile}
                    >
                      <X className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <Upload
                    className="text-muted-foreground size-6"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-medium">
                      Drag and drop an Audio Source here
                    </p>
                    <p className="text-muted-foreground text-xs">
                      or browse to select a single audio or video file
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadMutation.isPending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Browse file
                  </Button>
                </>
              )}
            </div>
          </div>

          <fieldset className="space-y-2" disabled={uploadMutation.isPending}>
            <legend className="text-sm font-medium">Spoken Language</legend>
            <div className="grid grid-cols-2 gap-2">
              {LANGUAGE_OPTIONS.map((option) => {
                const isSelected = language === option.value;
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "border-input hover:bg-accent/40",
                    )}
                  >
                    <input
                      type="radio"
                      name="language"
                      value={option.value}
                      checked={isSelected}
                      onChange={() => {
                        setLanguage(option.value);
                        if (errorMessage) {
                          setErrorMessage(null);
                        }
                      }}
                      className="accent-primary"
                    />
                    <span>{option.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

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
              disabled={uploadMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!stagedFile || uploadMutation.isPending}
            >
              {uploadMutation.isPending ? "Uploading..." : "Transcribe"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
