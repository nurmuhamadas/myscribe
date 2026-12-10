import { Link, Route, Routes } from "react-router";

import { Button } from "@/components/ui/button";
import { ProjectsPage } from "@/pages/ProjectsPage";
import { ProjectWorkspacePage } from "@/pages/ProjectWorkspacePage";

function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <Button asChild variant="outline">
        <Link to="/">Back to Projects</Link>
      </Button>
    </main>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<ProjectsPage />} />
      <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
      <Route
        path="/projects/:projectId/folders/:folderId"
        element={<ProjectWorkspacePage />}
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
