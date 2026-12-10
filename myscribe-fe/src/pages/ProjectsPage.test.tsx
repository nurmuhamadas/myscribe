import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import type { Project } from "@/lib/projects";
import { renderApp } from "@/test/render";
import { server } from "@/test/server";

function makeProject(
  overrides: Partial<Project> & { id: string; name: string },
): Project {
  return {
    description: null,
    folder_count: 0,
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    ...overrides,
  };
}

describe("ProjectsPage", () => {
  it("renders an empty state when no Projects exist", async () => {
    renderApp();

    expect(
      screen.getByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/no projects yet/i)).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /new project/i }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("renders alphabetically sorted Project cards with descriptions and Folder counts", async () => {
    server.use(
      http.get(apiUrl("/api/projects"), () => {
        return HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000003",
            name: "zebra Notes",
            description: "Field recordings",
            folder_count: 3,
          }),
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Alpha Research",
            description: null,
            folder_count: 0,
          }),
          makeProject({
            id: "00000000-0000-0000-0000-000000000002",
            name: "beta Interviews",
            description: "Customer discovery sessions",
            folder_count: 1,
          }),
        ]);
      }),
    );

    renderApp();

    const projectHeadings = await screen.findAllByRole("heading", { level: 2 });
    expect(projectHeadings.map((heading) => heading.textContent)).toEqual([
      "Alpha Research",
      "beta Interviews",
      "zebra Notes",
    ]);

    expect(screen.getByText("Customer discovery sessions")).toBeInTheDocument();
    expect(screen.getByText("Field recordings")).toBeInTheDocument();
    expect(screen.getByText("0 Folders")).toBeInTheDocument();
    expect(screen.getByText("1 Folder")).toBeInTheDocument();
    expect(screen.getByText("3 Folders")).toBeInTheDocument();
  });

  it("creates a Project from the New Project dialog, trims whitespace, and refreshes the list", async () => {
    const user = userEvent.setup();
    const store: Project[] = [];
    let capturedBody: { name?: string; description?: string | null } | null =
      null;

    server.use(
      http.get(apiUrl("/api/projects"), () => {
        return HttpResponse.json(store);
      }),
      http.post(apiUrl("/api/projects"), async ({ request }) => {
        const body = (await request.json()) as {
          name: string;
          description?: string | null;
        };
        capturedBody = body;
        const created = makeProject({
          id: "00000000-0000-0000-0000-000000000010",
          name: body.name.trim(),
          description: body.description?.trim() || null,
          folder_count: 0,
        });
        store.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );

    renderApp();

    expect(await screen.findByText(/no projects yet/i)).toBeInTheDocument();

    await user.click(
      screen.getAllByRole("button", { name: /new project/i })[0],
    );

    const dialog = screen.getByRole("dialog", { name: /new project/i });
    await user.type(
      within(dialog).getByLabelText(/name/i),
      "  Podcast Interviews  ",
    );
    await user.type(
      within(dialog).getByLabelText(/description/i),
      "  Season 2 transcripts  ",
    );
    await user.click(
      within(dialog).getByRole("button", { name: /create project/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /new project/i }),
      ).not.toBeInTheDocument();
    });

    expect(capturedBody).toEqual({
      name: "Podcast Interviews",
      description: "Season 2 transcripts",
    });
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Podcast Interviews",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Season 2 transcripts")).toBeInTheDocument();
    expect(screen.getByText("0 Folders")).toBeInTheDocument();
  });

  it("shows inline validation errors for empty, whitespace-only, and >255-character Project names", async () => {
    const user = userEvent.setup();
    let postCallCount = 0;

    server.use(
      http.post(apiUrl("/api/projects"), () => {
        postCallCount += 1;
        return HttpResponse.json({}, { status: 201 });
      }),
    );

    renderApp();

    expect(await screen.findByText(/no projects yet/i)).toBeInTheDocument();
    await user.click(
      screen.getAllByRole("button", { name: /new project/i })[0],
    );

    const dialog = screen.getByRole("dialog", { name: /new project/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    const submitButton = within(dialog).getByRole("button", {
      name: /create project/i,
    });

    await user.type(nameInput, "   ");
    await user.click(submitButton);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /project name is required/i,
    );

    await user.clear(nameInput);
    await user.click(nameInput);
    await user.paste("a".repeat(256));
    await user.click(submitButton);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /at most 255 characters/i,
    );
    expect(postCallCount).toBe(0);
    expect(dialog).toBeInTheDocument();
  });

  it("surfaces 409 Conflict duplicate-name errors inline without closing the dialog", async () => {
    const user = userEvent.setup();

    server.use(
      http.get(apiUrl("/api/projects"), () => {
        return HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Research Notes",
          }),
        ]);
      }),
      http.post(apiUrl("/api/projects"), () => {
        return HttpResponse.json(
          { detail: "A Project with this name already exists." },
          { status: 409 },
        );
      }),
    );

    renderApp();

    expect(
      await screen.findByRole("heading", { level: 2, name: "Research Notes" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /new project/i }));

    const dialog = screen.getByRole("dialog", { name: /new project/i });
    await user.type(within(dialog).getByLabelText(/name/i), "research notes");
    await user.click(
      within(dialog).getByRole("button", { name: /create project/i }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A Project with this name already exists.",
    );
    expect(dialog).toBeInTheDocument();
  });
});
