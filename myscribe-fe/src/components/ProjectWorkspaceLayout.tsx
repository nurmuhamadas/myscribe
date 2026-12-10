import { ArrowLeft, ChevronRight, Pencil } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { EditProjectDialog } from "@/components/EditProjectDialog";
import { FolderTree } from "@/components/FolderTree";
import { Button } from "@/components/ui/button";
import type { Folder } from "@/lib/folders";
import type { Project } from "@/lib/projects";

export interface WorkspaceNotFoundProps {
  title: string;
  description: string;
}

export function WorkspaceNotFound({
  title,
  description,
}: WorkspaceNotFoundProps) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-muted-foreground text-sm">{description}</p>
      <Button asChild variant="outline">
        <Link to="/">Back to Projects</Link>
      </Button>
    </main>
  );
}

export interface WorkspaceBreadcrumbItem {
  label: string;
  to?: string;
}

export interface ProjectWorkspaceLayoutProps {
  project: Project;
  folders: Folder[];
  activeFolderId: string | null;
  breadcrumbs: WorkspaceBreadcrumbItem[];
  headerActions?: ReactNode;
  children: ReactNode;
}

export function ProjectWorkspaceLayout({
  project,
  folders,
  activeFolderId,
  breadcrumbs,
  headerActions,
  children,
}: ProjectWorkspaceLayoutProps) {
  const [isEditProjectOpen, setIsEditProjectOpen] = useState(false);

  return (
    <div className="flex flex-1 flex-col md:flex-row">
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
          folders={folders}
          activeFolderId={activeFolderId}
        />
      </aside>

      <main className="flex flex-1 flex-col gap-8 p-6 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm">
              {breadcrumbs.length === 1 ? (
                <li>
                  <span
                    aria-current="page"
                    className="text-foreground text-xl font-semibold tracking-tight"
                  >
                    {breadcrumbs[0].label}
                  </span>
                </li>
              ) : (
                breadcrumbs.map((crumb, index) => {
                  const isLast = index === breadcrumbs.length - 1;
                  return (
                    <Fragment key={`${crumb.to ?? "current"}-${index}`}>
                      {index > 0 ? (
                        <li aria-hidden="true">
                          <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                        </li>
                      ) : null}
                      <li>
                        {isLast || !crumb.to ? (
                          <span
                            aria-current="page"
                            className="text-foreground text-base font-semibold tracking-tight"
                          >
                            {crumb.label}
                          </span>
                        ) : (
                          <Link
                            to={crumb.to}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {crumb.label}
                          </Link>
                        )}
                      </li>
                    </Fragment>
                  );
                })
              )}
            </ol>
          </nav>

          {headerActions ? (
            <div className="flex flex-wrap items-center gap-2">
              {headerActions}
            </div>
          ) : null}
        </header>

        {children}
      </main>

      <EditProjectDialog
        project={project}
        open={isEditProjectOpen}
        onOpenChange={setIsEditProjectOpen}
      />
    </div>
  );
}
