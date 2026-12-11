import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface DeleteConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityLabel: string;
  targetName: string;
  warningText?: string;
  isPending?: boolean;
  errorMessage?: string | null;
  onConfirm: () => void;
}

const DEFAULT_WARNING_TEXT =
  "All nested Folders and Items inside it will be permanently deleted. This action cannot be undone.";

export function DeleteConfirmDialog({
  open,
  onOpenChange,
  entityLabel,
  targetName,
  warningText = DEFAULT_WARNING_TEXT,
  isPending = false,
  errorMessage = null,
  onConfirm,
}: DeleteConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {entityLabel}</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete{" "}
            <span className="text-foreground font-medium">{targetName}</span>?{" "}
            {warningText}
          </DialogDescription>
        </DialogHeader>

        {errorMessage ? (
          <p role="alert" className="text-destructive text-sm">
            {errorMessage}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={onConfirm}
            disabled={isPending}
          >
            {isPending ? "Deleting..." : `Delete ${entityLabel}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
