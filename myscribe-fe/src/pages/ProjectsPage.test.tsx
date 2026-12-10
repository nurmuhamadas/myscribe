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
    item_count: 0,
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
            item_count: 5,
          }),
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Alpha Research",
            description: null,
            folder_count: 0,
            item_count: 0,
          }),
          makeProject({
            id: "00000000-0000-0000-0000-000000000002",
            name: "beta Interviews",
            description: "Customer discovery sessions",
            folder_count: 1,
            item_count: 1,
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
    expect(screen.getByText("0 Items")).toBeInTheDocument();
    expect(screen.getByText("1 Item")).toBeInTheDocument();
    expect(screen.getByText("5 Items")).toBeInTheDocument();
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

  it("edits a Project via the Edit dialog, trims whitespace, allows clearing description, and re-sorts alphabetically", async () => {
    const user = userEvent.setup();
    let store: Project[] = [
      makeProject({
        id: "00000000-0000-0000-0000-000000000001",
        name: "Beta Interviews",
        description: "Old summary",
        folder_count: 2,
      }),
      makeProject({
        id: "00000000-0000-0000-0000-000000000002",
        name: "Gamma Notes",
        description: "Other project",
        folder_count: 0,
      }),
    ];
    let capturedPatch: { name?: string; description?: string | null } | null =
      null;

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json(store)),
      http.patch(
        apiUrl("/api/projects/:projectId"),
        async ({ params, request }) => {
          const body = (await request.json()) as {
            name?: string;
            description?: string | null;
          };
          capturedPatch = body;
          const existing = store.find((p) => p.id === params.projectId);
          if (!existing) {
            return HttpResponse.json(
              { detail: "Project not found." },
              { status: 404 },
            );
          }
          const updated: Project = {
            ...existing,
            name: body.name !== undefined ? body.name.trim() : existing.name,
            description:
              body.description !== undefined
                ? body.description?.trim() || null
                : existing.description,
          };
          store = store.map((p) => (p.id === updated.id ? updated : p));
          return HttpResponse.json(updated);
        },
      ),
    );

    renderApp();

    const initialHeadings = await screen.findAllByRole("heading", { level: 2 });
    expect(initialHeadings.map((h) => h.textContent)).toEqual([
      "Beta Interviews",
      "Gamma Notes",
    ]);

    await user.click(
      screen.getByRole("button", { name: /edit beta interviews/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /edit project/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    const descriptionInput = within(dialog).getByLabelText(/description/i);

    expect(nameInput).toHaveValue("Beta Interviews");
    expect(descriptionInput).toHaveValue("Old summary");

    await user.clear(nameInput);
    await user.type(nameInput, "  Zebra Interviews  ");
    await user.clear(descriptionInput);
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /edit project/i }),
      ).not.toBeInTheDocument();
    });

    expect(capturedPatch).toEqual({
      name: "Zebra Interviews",
      description: null,
    });

    await waitFor(() => {
      const updatedHeadings = screen.getAllByRole("heading", { level: 2 });
      expect(updatedHeadings.map((h) => h.textContent)).toEqual([
        "Gamma Notes",
        "Zebra Interviews",
      ]);
    });
    expect(screen.queryByText("Old summary")).not.toBeInTheDocument();
  });

  it("shows inline validation errors when editing a Project with empty or >255-character names", async () => {
    const user = userEvent.setup();
    let patchCallCount = 0;

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Alpha Research",
          }),
        ]),
      ),
      http.patch(apiUrl("/api/projects/:projectId"), () => {
        patchCallCount += 1;
        return HttpResponse.json({});
      }),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Alpha Research" });
    await user.click(
      screen.getByRole("button", { name: /edit alpha research/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /edit project/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    const saveButton = within(dialog).getByRole("button", {
      name: /save changes/i,
    });

    await user.clear(nameInput);
    await user.type(nameInput, "   ");
    await user.click(saveButton);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /project name is required/i,
    );

    await user.clear(nameInput);
    await user.click(nameInput);
    await user.paste("x".repeat(256));
    await user.click(saveButton);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /at most 255 characters/i,
    );
    expect(patchCallCount).toBe(0);
    expect(dialog).toBeInTheDocument();
  });

  it("surfaces 409 Conflict errors inline in the Edit dialog without closing it", async () => {
    const user = userEvent.setup();

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Alpha Research",
          }),
          makeProject({
            id: "00000000-0000-0000-0000-000000000002",
            name: "Beta Interviews",
          }),
        ]),
      ),
      http.patch(apiUrl("/api/projects/:projectId"), () => {
        return HttpResponse.json(
          { detail: "A Project with this name already exists." },
          { status: 409 },
        );
      }),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Beta Interviews" });
    await user.click(
      screen.getByRole("button", { name: /edit beta interviews/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /edit project/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "alpha research");
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A Project with this name already exists.",
    );
    expect(dialog).toBeInTheDocument();
  });

  it("warns about permanent deletion of nested Folders and Items and does nothing when Delete is cancelled", async () => {
    const user = userEvent.setup();
    let deleteCallCount = 0;

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Podcast Archive",
            folder_count: 4,
          }),
        ]),
      ),
      http.delete(apiUrl("/api/projects/:projectId"), () => {
        deleteCallCount += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Podcast Archive" });
    await user.click(
      screen.getByRole("button", { name: /delete podcast archive/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /delete project/i });
    expect(dialog).toHaveTextContent("Podcast Archive");
    expect(dialog).toHaveTextContent(/folders/i);
    expect(dialog).toHaveTextContent(/items/i);
    expect(dialog).toHaveTextContent(/permanently deleted/i);

    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete project/i }),
      ).not.toBeInTheDocument();
    });
    expect(deleteCallCount).toBe(0);
    expect(
      screen.getByRole("heading", { level: 2, name: "Podcast Archive" }),
    ).toBeInTheDocument();
  });

  it("deletes a Project after confirmation and refreshes the list", async () => {
    const user = userEvent.setup();
    let store: Project[] = [
      makeProject({
        id: "00000000-0000-0000-0000-000000000001",
        name: "Podcast Archive",
      }),
      makeProject({
        id: "00000000-0000-0000-0000-000000000002",
        name: "Research Notes",
      }),
    ];
    let deletedId: string | null = null;

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json(store)),
      http.delete(apiUrl("/api/projects/:projectId"), ({ params }) => {
        deletedId = String(params.projectId);
        store = store.filter((p) => p.id !== deletedId);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Podcast Archive" });
    await user.click(
      screen.getByRole("button", { name: /delete podcast archive/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /delete project/i });
    await user.click(
      within(dialog).getByRole("button", { name: /delete project/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete project/i }),
      ).not.toBeInTheDocument();
    });

    expect(deletedId).toBe("00000000-0000-0000-0000-000000000001");
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { level: 2, name: "Podcast Archive" }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("heading", { level: 2, name: "Research Notes" }),
    ).toBeInTheDocument();
  });

  it("displays an inline error when deleting a Project fails", async () => {
    const user = userEvent.setup();

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([
          makeProject({
            id: "00000000-0000-0000-0000-000000000001",
            name: "Podcast Archive",
          }),
        ]),
      ),
      http.delete(apiUrl("/api/projects/:projectId"), () => {
        return HttpResponse.json(
          { detail: "Project not found." },
          { status: 404 },
        );
      }),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Podcast Archive" });
    await user.click(
      screen.getByRole("button", { name: /delete podcast archive/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /delete project/i });
    await user.click(
      within(dialog).getByRole("button", { name: /delete project/i }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Project not found.",
    );
    expect(dialog).toBeInTheDocument();
  });
});
