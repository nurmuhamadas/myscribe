import { Link, Route, Routes } from "react-router";

import { AppLayout } from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { ItemDetailPage } from "@/pages/ItemDetailPage";
import { ProjectsPage } from "@/pages/ProjectsPage";
import { ProjectWorkspacePage } from "@/pages/ProjectWorkspacePage";

function NotFoundPage() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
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
      <Route element={<AppLayout />}>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
        <Route
          path="/projects/:projectId/folders/:folderId"
          element={<ProjectWorkspacePage />}
        />
        <Route
          path="/projects/:projectId/items/:itemId"
          element={<ItemDetailPage />}
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
