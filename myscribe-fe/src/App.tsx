import { useQuery } from "@tanstack/react-query";
import { Link, Route, Routes } from "react-router";

import { Button } from "@/components/ui/button";
import { API_BASE_URL, apiUrl } from "@/lib/api";

interface HealthResponse {
  status: string;
}

async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch(apiUrl("/health"));
  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}

function HomePage() {
  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: fetchHealth,
  });

  const apiStatus = healthQuery.isSuccess
    ? healthQuery.data.status
    : healthQuery.isError
      ? "unavailable"
      : "checking...";

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">MyScribe</h1>
      <p className="text-muted-foreground">
        Organize audio transcripts into Projects and Folders.
      </p>
      <p className="text-xs text-muted-foreground">API: {API_BASE_URL}</p>
      <p className="text-xs text-muted-foreground">API status: {apiStatus}</p>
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
