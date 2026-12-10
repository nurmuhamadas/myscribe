import { useQuery } from "@tanstack/react-query";
import { Folder, FolderOpen, Plus } from "lucide-react";
import { useState } from "react";

import { CreateProjectDialog } from "@/components/CreateProjectDialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { listProjects, projectsQueryKey, type Project } from "@/lib/projects";

function sortProjectsAlphabetically(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => {
    const aName = a.name.toLowerCase();
    const bName = b.name.toLowerCase();
    if (aName < bName) return -1;
    if (aName > bName) return 1;
    return a.id.localeCompare(b.id);
  });
}

function formatFolderCount(count: number): string {
  return count === 1 ? "1 Folder" : `${count} Folders`;
}

export function ProjectsPage() {
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const projectsQuery = useQuery({
    queryKey: projectsQueryKey,
    queryFn: listProjects,
  });

  const projects = sortProjectsAlphabetically(projectsQuery.data ?? []);

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-6">
        <div className="space-y-1">
          <p className="text-muted-foreground text-sm font-medium">MyScribe</p>
          <h1 className="text-3xl font-semibold tracking-tight">Projects</h1>
        </div>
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
          <Button type="button">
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
            <Card key={project.id} className="justify-between">
              <CardHeader>
                <CardTitle>
                  <h2 className="truncate text-lg font-semibold">
                    {project.name}
                  </h2>
                </CardTitle>
                {project.description ? (
                  <CardDescription className="line-clamp-3">
                    {project.description}
                  </CardDescription>
                ) : null}
              </CardHeader>
              <CardContent>
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Folder className="size-4" aria-hidden="true" />
                  <span>{formatFolderCount(project.folder_count)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
      <CreateProjectDialog
        open={isCreateDialogOpen}
        onOpenChange={setIsCreateDialogOpen}
      />
    </main>
  );
}
