import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import type { Folder } from "@/lib/folders";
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

function makeFolder(
  overrides: Partial<Folder> & { id: string; project_id: string; name: string },
): Folder {
  return {
    parent_id: null,
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    ...overrides,
  };
}

describe("ProjectWorkspacePage", () => {
  it("opens a Project by clicking its card on / and displays the two-pane workspace with sorted root Folders and Items placeholder", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const project = makeProject({
      id: projectId,
      name: "Client Interviews",
      description: "Q2 customer discovery",
      folder_count: 2,
    });
    const folders: Folder[] = [
      makeFolder({
        id: "10000000-0000-0000-0000-000000000002",
        project_id: projectId,
        name: "zebra Notes",
      }),
      makeFolder({
        id: "10000000-0000-0000-0000-000000000001",
        project_id: projectId,
        name: "Alpha Sessions",
      }),
      makeFolder({
        id: "10000000-0000-0000-0000-000000000003",
        project_id: projectId,
        parent_id: "10000000-0000-0000-0000-000000000001",
        name: "Nested Child",
      }),
    ];

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
    );

    renderApp();

    const projectLink = await screen.findByRole("link", {
      name: "Client Interviews",
    });
    await user.click(projectLink);

    const sidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    expect(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    ).toHaveAttribute("href", "/");
    expect(
      within(sidebar).getByRole("heading", {
        level: 1,
        name: "Client Interviews",
      }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByText("Q2 customer discovery"),
    ).toBeInTheDocument();

    const main = screen.getByRole("main");
    const folderList = within(main).getByRole("list", {
      name: /folders/i,
    });
    const folderItems = within(folderList).getAllByRole("listitem");
    expect(folderItems.map((item) => item.textContent?.trim())).toEqual([
      "Alpha Sessions",
      "zebra Notes",
    ]);
    // Nested child is not listed as a root folder in the main pane
    expect(within(main).queryByText("Nested Child")).not.toBeInTheDocument();

    // Empty Items placeholder
    expect(
      within(main).getByRole("heading", { name: /^items$/i }),
    ).toBeInTheDocument();
    expect(within(main).getByText(/no items yet/i)).toBeInTheDocument();
  });

  it("keeps Edit and Delete buttons on Project cards from navigating into the Project", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const project = makeProject({
      id: projectId,
      name: "Podcast Archive",
      description: "Episodes",
    });

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
    );

    renderApp();

    await screen.findByRole("heading", { level: 2, name: "Podcast Archive" });

    await user.click(
      screen.getByRole("button", { name: /edit podcast archive/i }),
    );
    expect(
      screen.getByRole("dialog", { name: /edit project/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: /project sidebar/i }),
    ).not.toBeInTheDocument();
  });

  it("edits Project details from inside the workspace and updates sidebar and header", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    let currentProject = makeProject({
      id: projectId,
      name: "Initial Project",
      description: "Old description",
      folder_count: 0,
    });

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([currentProject]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(currentProject),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.patch(apiUrl(`/api/projects/${projectId}`), async ({ request }) => {
        const body = (await request.json()) as {
          name?: string;
          description?: string | null;
        };
        currentProject = {
          ...currentProject,
          name: body.name ?? currentProject.name,
          description:
            body.description !== undefined
              ? body.description
              : currentProject.description,
        };
        return HttpResponse.json(currentProject);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const sidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    expect(
      within(sidebar).getByRole("heading", {
        level: 1,
        name: "Initial Project",
      }),
    ).toBeInTheDocument();

    await user.click(
      within(sidebar).getByRole("button", { name: /edit project/i }),
    );

    const dialog = screen.getByRole("dialog", { name: /edit project/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    const descriptionInput = within(dialog).getByLabelText(/description/i);

    await user.clear(nameInput);
    await user.type(nameInput, "Renamed Workspace Project");
    await user.clear(descriptionInput);
    await user.type(descriptionInput, "Updated description");
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /edit project/i }),
      ).not.toBeInTheDocument();
    });

    expect(
      await within(sidebar).findByRole("heading", {
        level: 1,
        name: "Renamed Workspace Project",
      }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByText("Updated description"),
    ).toBeInTheDocument();
  });

  it("creates a root Folder with slashes, trims whitespace, refreshes folder_count on /, and handles validation and 409 Conflict", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const folders: Folder[] = [];
    let project = makeProject({
      id: projectId,
      name: "Field Research",
      folder_count: 0,
    });
    let capturedBody: { name?: string; parent_id?: string | null } | null =
      null;

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.post(
        apiUrl(`/api/projects/${projectId}/folders`),
        async ({ request }) => {
          const body = (await request.json()) as {
            name: string;
            parent_id?: string | null;
          };
          capturedBody = body;
          const trimmed = body.name.trim();
          const duplicate = folders.some(
            (f) =>
              f.parent_id === (body.parent_id ?? null) &&
              f.name.toLowerCase() === trimmed.toLowerCase(),
          );
          if (duplicate) {
            return HttpResponse.json(
              {
                detail:
                  "A Folder with this name already exists in this location.",
              },
              { status: 409 },
            );
          }
          const created = makeFolder({
            id: `10000000-0000-0000-0000-00000000000${folders.length + 1}`,
            project_id: projectId,
            parent_id: body.parent_id ?? null,
            name: trimmed,
          });
          folders.push(created);
          project = { ...project, folder_count: folders.length };
          return HttpResponse.json(created, { status: 201 });
        },
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    expect(await screen.findByText(/no folders yet/i)).toBeInTheDocument();
    const main = screen.getByRole("main");

    // Open New Folder dialog and test inline validation
    await user.click(within(main).getByRole("button", { name: /new folder/i }));
    const dialog = screen.getByRole("dialog", { name: /new folder/i });
    const nameInput = within(dialog).getByLabelText(/name/i);
    const submitButton = within(dialog).getByRole("button", {
      name: /create folder/i,
    });

    await user.type(nameInput, "   ");
    await user.click(submitButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /folder name is required/i,
    );

    await user.clear(nameInput);
    await user.click(nameInput);
    await user.paste("f".repeat(256));
    await user.click(submitButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /at most 255 characters/i,
    );

    // Create valid folder with `/` and whitespace
    await user.clear(nameInput);
    await user.type(nameInput, "  2026/04 Interviews  ");
    await user.click(submitButton);

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /new folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(capturedBody).toEqual({
      name: "2026/04 Interviews",
      parent_id: null,
    });
    expect(
      await within(main).findByText("2026/04 Interviews"),
    ).toBeInTheDocument();

    // Attempt duplicate name -> 409 Conflict inline
    await user.click(within(main).getByRole("button", { name: /new folder/i }));
    const conflictDialog = screen.getByRole("dialog", { name: /new folder/i });
    await user.type(
      within(conflictDialog).getByLabelText(/name/i),
      "2026/04 interviews",
    );
    await user.click(
      within(conflictDialog).getByRole("button", { name: /create folder/i }),
    );

    expect(await within(conflictDialog).findByRole("alert")).toHaveTextContent(
      "A Folder with this name already exists in this location.",
    );
    expect(conflictDialog).toBeInTheDocument();

    // Cancel and navigate back to / -> folder_count reflects created Folder
    await user.click(
      within(conflictDialog).getByRole("button", { name: /cancel/i }),
    );
    const sidebar = screen.getByRole("complementary", {
      name: /project sidebar/i,
    });
    await user.click(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    );

    expect(await screen.findByText("1 Folder")).toBeInTheDocument();
  });

  it("renders a clear not-found state with a link back to / for a nonexistent Project URL", async () => {
    const missingId = "00000000-0000-0000-0000-000000000999";

    server.use(
      http.get(apiUrl(`/api/projects/${missingId}`), () =>
        HttpResponse.json({ detail: "Project not found." }, { status: 404 }),
      ),
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([])),
    );

    renderApp({ initialEntries: [`/projects/${missingId}`] });

    expect(
      await screen.findByRole("heading", { name: /project not found/i }),
    ).toBeInTheDocument();

    const backLink = screen.getByRole("link", { name: /back to projects/i });
    expect(backLink).toHaveAttribute("href", "/");

    const user = userEvent.setup();
    await user.click(backLink);

    expect(
      await screen.findByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
  });
});
