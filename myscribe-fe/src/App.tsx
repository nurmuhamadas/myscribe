import { Link, Route, Routes } from "react-router";

import { Button } from "@/components/ui/button";
import { API_BASE_URL } from "@/lib/api";

function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">MyScribe</h1>
      <p className="text-muted-foreground">
        Organize audio transcripts into Projects and Folders.
      </p>
      <p className="text-xs text-muted-foreground">API: {API_BASE_URL}</p>
    </main>
  );
}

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
      <Route path="/" element={<HomePage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
