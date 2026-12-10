import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";

import { sortFoldersAlphabetically, type Folder } from "@/lib/folders";
import { cn } from "@/lib/utils";

interface FolderTreeProps {
  projectId: string;
  projectName: string;
  folders: Folder[];
  activeFolderId: string | null;
}

interface FolderTreeNodeProps {
  projectId: string;
  folder: Folder;
  childrenByParent: Map<string | null, Folder[]>;
  expandedIds: Set<string>;
  activeFolderId: string | null;
  onToggleExpand: (folderId: string) => void;
}

function FolderTreeNode({
  projectId,
  folder,
  childrenByParent,
  expandedIds,
  activeFolderId,
  onToggleExpand,
}: FolderTreeNodeProps) {
  const children = childrenByParent.get(folder.id) ?? [];
  const hasChildren = children.length > 0;
  const isExpanded = expandedIds.has(folder.id);
  const isActive = activeFolderId === folder.id;

  return (
    <li>
      <div className="flex items-center gap-0.5">
        {hasChildren ? (
          <button
            type="button"
            aria-label={
              isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`
            }
            aria-expanded={isExpanded}
            onClick={() => onToggleExpand(folder.id)}
            className="text-muted-foreground hover:bg-accent/60 hover:text-foreground inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-colors"
          >
            {isExpanded ? (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="inline-block size-6 shrink-0" aria-hidden="true" />
        )}

        <Link
          to={`/projects/${projectId}/folders/${folder.id}`}
          aria-current={isActive ? "page" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
            isActive
              ? "bg-accent text-accent-foreground font-medium"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          {isActive ? (
            <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <FolderIcon className="size-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{folder.name}</span>
        </Link>
      </div>

      {hasChildren && isExpanded ? (
        <ul className="mt-0.5 space-y-0.5 pl-4">
          {children.map((child) => (
            <FolderTreeNode
              key={child.id}
              projectId={projectId}
              folder={child}
              childrenByParent={childrenByParent}
              expandedIds={expandedIds}
              activeFolderId={activeFolderId}
              onToggleExpand={onToggleExpand}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function FolderTree({
  projectId,
  projectName,
  folders,
  activeFolderId,
}: FolderTreeProps) {
  const { childrenByParent, ancestorIds } = useMemo(() => {
    const byParent = new Map<string | null, Folder[]>();
    const byId = new Map<string, Folder>();

    for (const folder of folders) {
      byId.set(folder.id, folder);
      const siblings = byParent.get(folder.parent_id) ?? [];
      siblings.push(folder);
      byParent.set(folder.parent_id, siblings);
    }

    for (const [parentKey, siblings] of byParent.entries()) {
      byParent.set(parentKey, sortFoldersAlphabetically(siblings));
    }

    const ancestors: string[] = [];
    if (activeFolderId) {
      const visited = new Set<string>([activeFolderId]);
      let current = byId.get(activeFolderId);
      while (current?.parent_id && !visited.has(current.parent_id)) {
        ancestors.push(current.parent_id);
        visited.add(current.parent_id);
        current = byId.get(current.parent_id);
      }
    }

    return { childrenByParent: byParent, ancestorIds: ancestors };
  }, [folders, activeFolderId]);

  const autoExpandKey = `${activeFolderId ?? ""}:${ancestorIds.join(",")}`;
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(ancestorIds),
  );
  const [lastAutoExpandKey, setLastAutoExpandKey] = useState(autoExpandKey);

  if (autoExpandKey !== lastAutoExpandKey) {
    setLastAutoExpandKey(autoExpandKey);
    if (ancestorIds.some((id) => !expandedIds.has(id))) {
      const next = new Set(expandedIds);
      for (const id of ancestorIds) {
        next.add(id);
      }
      setExpandedIds(next);
    }
  }

  function handleToggleExpand(folderId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }

  const rootFolders = childrenByParent.get(null) ?? [];
  const isProjectRootActive = activeFolderId === null;

  return (
    <nav aria-label="Folder tree" className="flex flex-1 flex-col gap-1">
      <Link
        to={`/projects/${projectId}`}
        aria-current={isProjectRootActive ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors",
          isProjectRootActive
            ? "bg-accent text-accent-foreground font-medium"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{projectName}</span>
      </Link>

      {rootFolders.length > 0 ? (
        <ul className="mt-1 space-y-0.5 pl-1">
          {rootFolders.map((folder) => (
            <FolderTreeNode
              key={folder.id}
              projectId={projectId}
              folder={folder}
              childrenByParent={childrenByParent}
              expandedIds={expandedIds}
              activeFolderId={activeFolderId}
              onToggleExpand={handleToggleExpand}
            />
          ))}
        </ul>
      ) : null}
    </nav>
  );
}
