import { useEffect, useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  exportItemTranscript,
  type ExportFormat,
  type Item,
} from "@/lib/items";

const DEFAULT_MAX_WORDS = "8";
const DEFAULT_MAX_DURATION = "10";
const DEFAULT_MAX_CHARS = "80";

interface ExportTranscriptDialogProps {
  item: Pick<Item, "id" | "name"> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function parsePositiveInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function ExportTranscriptDialog({
  item,
  open,
  onOpenChange,
}: ExportTranscriptDialogProps) {
  const baseId = useId();
  const [exportTxt, setExportTxt] = useState(false);
  const [exportCsv, setExportCsv] = useState(false);
  const [exportSrt, setExportSrt] = useState(false);
  const [maxWordsInput, setMaxWordsInput] = useState(DEFAULT_MAX_WORDS);
  const [maxDurationInput, setMaxDurationInput] =
    useState(DEFAULT_MAX_DURATION);
  const [maxCharsInput, setMaxCharsInput] = useState(DEFAULT_MAX_CHARS);
  const [sentenceAware, setSentenceAware] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setExportTxt(false);
      setExportCsv(false);
      setExportSrt(false);
      setMaxWordsInput(DEFAULT_MAX_WORDS);
      setMaxDurationInput(DEFAULT_MAX_DURATION);
      setMaxCharsInput(DEFAULT_MAX_CHARS);
      setSentenceAware(true);
      setIsExporting(false);
      setErrorMessage(null);
    }
  }, [open, item?.id]);

  const selectedFormats: ExportFormat[] = [];
  if (exportTxt) selectedFormats.push("txt");
  if (exportCsv) selectedFormats.push("csv");
  if (exportSrt) selectedFormats.push("srt");

  const parsedMaxWords = parsePositiveInteger(maxWordsInput);
  const parsedMaxDuration = parsePositiveNumber(maxDurationInput);
  const parsedMaxChars = parsePositiveInteger(maxCharsInput);

  const canDownload =
    item !== null &&
    selectedFormats.length > 0 &&
    parsedMaxWords !== null &&
    parsedMaxDuration !== null &&
    parsedMaxChars !== null &&
    !isExporting;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !item ||
      selectedFormats.length === 0 ||
      parsedMaxWords === null ||
      parsedMaxDuration === null ||
      parsedMaxChars === null
    ) {
      return;
    }

    setErrorMessage(null);
    setIsExporting(true);
    try {
      await exportItemTranscript(item, {
        formats: selectedFormats,
        maxWords: parsedMaxWords,
        maxDuration: parsedMaxDuration,
        maxChars: parsedMaxChars,
        sentenceAware,
      });
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to export Transcript.",
      );
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export Transcript</DialogTitle>
          <DialogDescription>
            {item
              ? `Choose one or more formats and configure Segment limits for "${item.name}".`
              : "Choose one or more formats and configure Segment limits."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-medium">Output formats</legend>
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2.5">
                <Checkbox
                  id={`${baseId}-txt`}
                  checked={exportTxt}
                  onCheckedChange={(checked) => setExportTxt(checked === true)}
                />
                <Label htmlFor={`${baseId}-txt`} className="font-normal">
                  Export as TXT
                </Label>
              </div>
              <div className="flex items-center gap-2.5">
                <Checkbox
                  id={`${baseId}-csv`}
                  checked={exportCsv}
                  onCheckedChange={(checked) => setExportCsv(checked === true)}
                />
                <Label htmlFor={`${baseId}-csv`} className="font-normal">
                  Export as CSV
                </Label>
              </div>
              <div className="flex items-center gap-2.5">
                <Checkbox
                  id={`${baseId}-srt`}
                  checked={exportSrt}
                  onCheckedChange={(checked) => setExportSrt(checked === true)}
                />
                <Label htmlFor={`${baseId}-srt`} className="font-normal">
                  Export as SRT
                </Label>
              </div>
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-max-words`}>
                Max words per segment
              </Label>
              <Input
                id={`${baseId}-max-words`}
                type="number"
                min={1}
                step={1}
                value={maxWordsInput}
                onChange={(event) => setMaxWordsInput(event.target.value)}
                aria-invalid={parsedMaxWords === null}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-max-duration`}>
                Max duration per segment (s)
              </Label>
              <Input
                id={`${baseId}-max-duration`}
                type="number"
                min="any"
                step="any"
                value={maxDurationInput}
                onChange={(event) => setMaxDurationInput(event.target.value)}
                aria-invalid={parsedMaxDuration === null}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-max-chars`}>
                Max characters per segment
              </Label>
              <Input
                id={`${baseId}-max-chars`}
                type="number"
                min={1}
                step={1}
                value={maxCharsInput}
                onChange={(event) => setMaxCharsInput(event.target.value)}
                aria-invalid={parsedMaxChars === null}
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Checkbox
              id={`${baseId}-sentence-aware`}
              checked={sentenceAware}
              onCheckedChange={(checked) => setSentenceAware(checked === true)}
            />
            <Label htmlFor={`${baseId}-sentence-aware`} className="font-normal">
              Sentence-Aware Segmentation
            </Label>
          </div>

          {errorMessage ? (
            <div
              role="alert"
              className="border-destructive/50 bg-destructive/5 text-destructive rounded-md border p-3 text-sm"
            >
              {errorMessage}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isExporting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canDownload}>
              {isExporting ? "Downloading..." : "Download"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
