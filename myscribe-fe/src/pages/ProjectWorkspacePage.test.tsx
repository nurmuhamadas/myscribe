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

  it("navigates into nested Folders from the main pane, displays clickable breadcrumbs, and navigates back via breadcrumbs", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const yearFolderId = "10000000-0000-0000-0000-000000000001";
    const q2FolderId = "10000000-0000-0000-0000-000000000002";
    const rawFolderId = "10000000-0000-0000-0000-000000000003";

    const project = makeProject({
      id: projectId,
      name: "Research Archive",
      folder_count: 3,
    });
    const yearFolder = makeFolder({
      id: yearFolderId,
      project_id: projectId,
      name: "2026",
    });
    const q2Folder = makeFolder({
      id: q2FolderId,
      project_id: projectId,
      parent_id: yearFolderId,
      name: "Q2",
    });
    const rawFolder = makeFolder({
      id: rawFolderId,
      project_id: projectId,
      parent_id: q2FolderId,
      name: "Raw Audio",
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([yearFolder, q2Folder, rawFolder]),
      ),
      http.get(apiUrl(`/api/folders/${yearFolderId}`), () =>
        HttpResponse.json({
          ...yearFolder,
          breadcrumbs: [{ id: yearFolderId, name: "2026" }],
          folders: [q2Folder],
        }),
      ),
      http.get(apiUrl(`/api/folders/${q2FolderId}`), () =>
        HttpResponse.json({
          ...q2Folder,
          breadcrumbs: [
            { id: yearFolderId, name: "2026" },
            { id: q2FolderId, name: "Q2" },
          ],
          folders: [rawFolder],
        }),
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    const yearLink = await within(main).findByRole("link", { name: "2026" });
    expect(yearLink).toHaveAttribute(
      "href",
      `/projects/${projectId}/folders/${yearFolderId}`,
    );

    // Click into 2026 -> shows Q2
    await user.click(yearLink);

    const q2Link = await within(main).findByRole("link", { name: "Q2" });
    expect(q2Link).toHaveAttribute(
      "href",
      `/projects/${projectId}/folders/${q2FolderId}`,
    );

    // Click into Q2 -> shows breadcrumbs Research Archive > 2026 > Q2 and child Raw Audio
    await user.click(q2Link);

    expect(
      await within(main).findByRole("link", { name: "Raw Audio" }),
    ).toBeInTheDocument();
    expect(within(main).getByText(/no items yet/i)).toBeInTheDocument();

    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Research Archive" }),
    ).toHaveAttribute("href", `/projects/${projectId}`);
    expect(
      within(breadcrumbNav).getByRole("link", { name: "2026" }),
    ).toHaveAttribute("href", `/projects/${projectId}/folders/${yearFolderId}`);
    expect(within(breadcrumbNav).getByText("Q2")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Click ancestor breadcrumb "2026" -> back to 2026
    await user.click(within(breadcrumbNav).getByRole("link", { name: "2026" }));
    expect(
      await within(main).findByRole("link", { name: "Q2" }),
    ).toBeInTheDocument();

    // Click root breadcrumb "Research Archive" -> back to Project root
    await user.click(
      within(breadcrumbNav).getByRole("link", { name: "Research Archive" }),
    );
    expect(
      await within(main).findByRole("link", { name: "2026" }),
    ).toBeInTheDocument();
  });

  it("renders a collapsible recursive sidebar Folder tree with independent expand/collapse, active highlighting, and auto-expanded ancestors", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const alphaId = "10000000-0000-0000-0000-000000000001";
    const zetaId = "10000000-0000-0000-0000-000000000002";
    const childBId = "10000000-0000-0000-0000-000000000003";
    const childAId = "10000000-0000-0000-0000-000000000004";
    const grandchildId = "10000000-0000-0000-0000-000000000005";

    const project = makeProject({
      id: projectId,
      name: "Podcast Series",
      folder_count: 5,
    });
    const alpha = makeFolder({
      id: alphaId,
      project_id: projectId,
      name: "Alpha",
    });
    const zeta = makeFolder({
      id: zetaId,
      project_id: projectId,
      name: "zeta",
    });
    const childB = makeFolder({
      id: childBId,
      project_id: projectId,
      parent_id: alphaId,
      name: "Beta Child",
    });
    const childA = makeFolder({
      id: childAId,
      project_id: projectId,
      parent_id: alphaId,
      name: "aardvark Child",
    });
    const grandchild = makeFolder({
      id: grandchildId,
      project_id: projectId,
      parent_id: childAId,
      name: "Deep Leaf",
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([zeta, childB, alpha, grandchild, childA]),
      ),
      http.get(apiUrl(`/api/folders/${childAId}`), () =>
        HttpResponse.json({
          ...childA,
          breadcrumbs: [
            { id: alphaId, name: "Alpha" },
            { id: childAId, name: "aardvark Child" },
          ],
          folders: [grandchild],
        }),
      ),
      http.get(apiUrl(`/api/folders/${grandchildId}`), () =>
        HttpResponse.json({
          ...grandchild,
          breadcrumbs: [
            { id: alphaId, name: "Alpha" },
            { id: childAId, name: "aardvark Child" },
            { id: grandchildId, name: "Deep Leaf" },
          ],
          folders: [],
        }),
      ),
    );

    const { unmount } = renderApp({
      initialEntries: [`/projects/${projectId}`],
    });

    const sidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    const treeNav = within(sidebar).getByRole("navigation", {
      name: /folder tree/i,
    });

    // Project root is active; Alpha's children are initially collapsed
    const rootLink = within(treeNav).getByRole("link", {
      name: "Podcast Series",
    });
    expect(rootLink).toHaveAttribute("aria-current", "page");
    expect(
      within(treeNav).queryByRole("link", { name: "aardvark Child" }),
    ).not.toBeInTheDocument();

    // Expand Alpha via its toggle button without navigating away from Project root
    const expandAlpha = await within(treeNav).findByRole("button", {
      name: /expand alpha/i,
    });
    expect(expandAlpha).toHaveAttribute("aria-expanded", "false");
    await user.click(expandAlpha);

    expect(
      within(treeNav).getByRole("button", { name: /collapse alpha/i }),
    ).toHaveAttribute("aria-expanded", "true");
    // Still on Project root!
    expect(rootLink).toHaveAttribute("aria-current", "page");

    // Children of Alpha are sorted alphabetically case-insensitively
    const childALink = within(treeNav).getByRole("link", {
      name: "aardvark Child",
    });
    const childBLink = within(treeNav).getByRole("link", {
      name: "Beta Child",
    });
    expect(
      childALink.compareDocumentPosition(childBLink) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Clicking "aardvark Child" in sidebar navigates into it and highlights it
    await user.click(childALink);

    const main = screen.getByRole("main");
    expect(
      await within(main).findByRole("link", { name: "Deep Leaf" }),
    ).toBeInTheDocument();
    expect(childALink).toHaveAttribute("aria-current", "page");
    expect(rootLink).not.toHaveAttribute("aria-current", "page");

    // Collapse Alpha via toggle button -> hides children without navigating
    await user.click(
      within(treeNav).getByRole("button", { name: /collapse alpha/i }),
    );
    expect(
      within(treeNav).queryByRole("link", { name: "aardvark Child" }),
    ).not.toBeInTheDocument();
    // Main pane still shows aardvark Child's contents
    expect(
      within(main).getByRole("link", { name: "Deep Leaf" }),
    ).toBeInTheDocument();

    unmount();

    // Direct navigation to deeply nested Folder auto-expands all ancestors and highlights active leaf
    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${grandchildId}`],
    });

    const deepSidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    const deepTree = within(deepSidebar).getByRole("navigation", {
      name: /folder tree/i,
    });

    const leafLink = await within(deepTree).findByRole("link", {
      name: "Deep Leaf",
    });
    expect(leafLink).toHaveAttribute("aria-current", "page");
    expect(
      within(deepTree).getByRole("link", { name: "Alpha" }),
    ).toBeInTheDocument();
    expect(
      within(deepTree).getByRole("link", { name: "aardvark Child" }),
    ).toBeInTheDocument();
  });

  it("creates a nested Folder inside the currently open Folder, allows reusing a name from another parent, and surfaces 409 Conflict for duplicate siblings", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const parentFolderId = "10000000-0000-0000-0000-000000000001";

    let project = makeProject({
      id: projectId,
      name: "Client Notes",
      folder_count: 1,
    });
    const parentFolder = makeFolder({
      id: parentFolderId,
      project_id: projectId,
      name: "Notes",
    });
    const folders: Folder[] = [parentFolder];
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
      http.get(apiUrl(`/api/folders/${parentFolderId}`), () =>
        HttpResponse.json({
          ...parentFolder,
          breadcrumbs: [{ id: parentFolderId, name: "Notes" }],
          folders: folders.filter((f) => f.parent_id === parentFolderId),
        }),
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

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${parentFolderId}`],
    });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    expect(
      await within(main).findByText(/no folders yet/i),
    ).toBeInTheDocument();

    // Create child Folder with the same name as its parent ("Notes") -> allowed!
    await user.click(within(main).getByRole("button", { name: /new folder/i }));
    const dialog = screen.getByRole("dialog", { name: /new folder/i });
    await user.type(within(dialog).getByLabelText(/name/i), "Notes");
    await user.click(
      within(dialog).getByRole("button", { name: /create folder/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /new folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(capturedBody).toEqual({
      name: "Notes",
      parent_id: parentFolderId,
    });
    expect(
      await within(main).findByRole("link", { name: "Notes" }),
    ).toBeInTheDocument();

    // Attempt duplicate sibling inside the same nested Folder -> 409 Conflict inline
    await user.click(within(main).getByRole("button", { name: /new folder/i }));
    const conflictDialog = screen.getByRole("dialog", { name: /new folder/i });
    await user.type(within(conflictDialog).getByLabelText(/name/i), "notes");
    await user.click(
      within(conflictDialog).getByRole("button", { name: /create folder/i }),
    );

    expect(await within(conflictDialog).findByRole("alert")).toHaveTextContent(
      "A Folder with this name already exists in this location.",
    );

    // Close dialog and navigate back to / -> folder_count updated to 2
    await user.click(
      within(conflictDialog).getByRole("button", { name: /cancel/i }),
    );
    const sidebar = screen.getByRole("complementary", {
      name: /project sidebar/i,
    });
    await user.click(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    );
    expect(await screen.findByText("2 Folders")).toBeInTheDocument();
  });

  it("renders a clear not-found state with a link back to / for a nonexistent Folder URL", async () => {
    const projectId = "00000000-0000-0000-0000-000000000001";
    const missingFolderId = "10000000-0000-0000-0000-000000000999";
    const project = makeProject({
      id: projectId,
      name: "Existing Project",
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/folders/${missingFolderId}`), () =>
        HttpResponse.json({ detail: "Folder not found." }, { status: 404 }),
      ),
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${missingFolderId}`],
    });

    expect(
      await screen.findByRole("heading", { name: /folder not found/i }),
    ).toBeInTheDocument();

    const backLink = screen.getByRole("link", { name: /back to projects/i });
    expect(backLink).toHaveAttribute("href", "/");

    const user = userEvent.setup();
    await user.click(backLink);
    expect(
      await screen.findByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
  });

  it("renders a clear not-found state with a link back to / when the Folder belongs to a different Project", async () => {
    const projectAId = "00000000-0000-0000-0000-000000000001";
    const projectBId = "00000000-0000-0000-0000-000000000002";
    const folderInBId = "10000000-0000-0000-0000-000000000002";

    const projectA = makeProject({
      id: projectAId,
      name: "Project A",
    });
    const folderInB = makeFolder({
      id: folderInBId,
      project_id: projectBId,
      name: "Foreign Folder",
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectAId}`), () =>
        HttpResponse.json(projectA),
      ),
      http.get(apiUrl(`/api/projects/${projectAId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/folders/${folderInBId}`), () =>
        HttpResponse.json({
          ...folderInB,
          breadcrumbs: [{ id: folderInBId, name: "Foreign Folder" }],
          folders: [],
        }),
      ),
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([projectA])),
    );

    renderApp({
      initialEntries: [`/projects/${projectAId}/folders/${folderInBId}`],
    });

    expect(
      await screen.findByRole("heading", { name: /folder not found/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Foreign Folder")).not.toBeInTheDocument();

    const backLink = screen.getByRole("link", { name: /back to projects/i });
    expect(backLink).toHaveAttribute("href", "/");
  });

  it("deletes a child Folder from the main pane after confirmation, supports cancellation, and syncs sidebar and Project folder_count", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const archiveId = "10000000-0000-0000-0000-000000000001";
    const nestedChildId = "10000000-0000-0000-0000-000000000002";
    const activeId = "10000000-0000-0000-0000-000000000003";

    let folders: Folder[] = [
      makeFolder({
        id: archiveId,
        project_id: projectId,
        name: "Archive",
      }),
      makeFolder({
        id: nestedChildId,
        project_id: projectId,
        parent_id: archiveId,
        name: "2025",
      }),
      makeFolder({
        id: activeId,
        project_id: projectId,
        name: "Active",
      }),
    ];
    let project = makeProject({
      id: projectId,
      name: "Client Interviews",
      folder_count: folders.length,
    });
    const deletedIds: string[] = [];

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.delete(apiUrl("/api/folders/:folderId"), ({ params }) => {
        const targetId = String(params.folderId);
        deletedIds.push(targetId);
        // Cascade-delete target and descendants
        const toRemove = new Set<string>([targetId]);
        let added = true;
        while (added) {
          added = false;
          for (const folder of folders) {
            if (
              folder.parent_id &&
              toRemove.has(folder.parent_id) &&
              !toRemove.has(folder.id)
            ) {
              toRemove.add(folder.id);
              added = true;
            }
          }
        }
        folders = folders.filter((f) => !toRemove.has(f.id));
        project = { ...project, folder_count: folders.length };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const sidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    const main = screen.getByRole("main");

    expect(
      await within(main).findByRole("link", { name: "Archive" }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByRole("link", { name: "Archive" }),
    ).toBeInTheDocument();

    // Open delete confirmation dialog and cancel
    await user.click(
      within(main).getByRole("button", { name: /delete archive/i }),
    );
    const cancelDialog = screen.getByRole("dialog", {
      name: /delete folder/i,
    });
    expect(cancelDialog).toHaveTextContent("Archive");
    expect(cancelDialog).toHaveTextContent(
      /all nested folders and items inside it will be permanently deleted/i,
    );

    await user.click(
      within(cancelDialog).getByRole("button", { name: /cancel/i }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete folder/i }),
      ).not.toBeInTheDocument();
    });
    expect(deletedIds).toEqual([]);
    expect(
      within(main).getByRole("link", { name: "Archive" }),
    ).toBeInTheDocument();

    // Open delete confirmation dialog again and confirm
    await user.click(
      within(main).getByRole("button", { name: /delete archive/i }),
    );
    const confirmDialog = screen.getByRole("dialog", {
      name: /delete folder/i,
    });
    await user.click(
      within(confirmDialog).getByRole("button", { name: /delete folder/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(deletedIds).toEqual([archiveId]);
    await waitFor(() => {
      expect(
        within(main).queryByRole("link", { name: "Archive" }),
      ).not.toBeInTheDocument();
    });
    expect(
      within(sidebar).queryByRole("link", { name: "Archive" }),
    ).not.toBeInTheDocument();
    expect(
      within(main).getByRole("link", { name: "Active" }),
    ).toBeInTheDocument();

    // Navigate back to / -> Project folder_count reflects cascade deletion (3 -> 1)
    await user.click(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    );
    expect(await screen.findByText("1 Folder")).toBeInTheDocument();
  });

  it("deletes the currently open nested Folder and navigates cleanly to its parent Folder", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const yearId = "10000000-0000-0000-0000-000000000001";
    const q2Id = "10000000-0000-0000-0000-000000000002";
    const leafId = "10000000-0000-0000-0000-000000000003";
    const siblingId = "10000000-0000-0000-0000-000000000004";

    let folders: Folder[] = [
      makeFolder({ id: yearId, project_id: projectId, name: "2026" }),
      makeFolder({
        id: q2Id,
        project_id: projectId,
        parent_id: yearId,
        name: "Q2",
      }),
      makeFolder({
        id: leafId,
        project_id: projectId,
        parent_id: q2Id,
        name: "Raw Audio",
      }),
      makeFolder({
        id: siblingId,
        project_id: projectId,
        parent_id: yearId,
        name: "Q1",
      }),
    ];
    let project = makeProject({
      id: projectId,
      name: "Research Archive",
      folder_count: folders.length,
    });

    function buildFolderDetail(id: string) {
      const folder = folders.find((f) => f.id === id);
      if (!folder) return null;
      const breadcrumbs: Array<{ id: string; name: string }> = [];
      let cursor: Folder | undefined = folder;
      while (cursor) {
        breadcrumbs.unshift({ id: cursor.id, name: cursor.name });
        cursor = cursor.parent_id
          ? folders.find((f) => f.id === cursor?.parent_id)
          : undefined;
      }
      return {
        ...folder,
        breadcrumbs,
        folders: folders.filter((f) => f.parent_id === folder.id),
      };
    }

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.get(apiUrl("/api/folders/:folderId"), ({ params }) => {
        const detail = buildFolderDetail(String(params.folderId));
        if (!detail) {
          return HttpResponse.json(
            { detail: "Folder not found." },
            { status: 404 },
          );
        }
        return HttpResponse.json(detail);
      }),
      http.delete(apiUrl("/api/folders/:folderId"), ({ params }) => {
        const targetId = String(params.folderId);
        const toRemove = new Set<string>([targetId]);
        let added = true;
        while (added) {
          added = false;
          for (const folder of folders) {
            if (
              folder.parent_id &&
              toRemove.has(folder.parent_id) &&
              !toRemove.has(folder.id)
            ) {
              toRemove.add(folder.id);
              added = true;
            }
          }
        }
        folders = folders.filter((f) => !toRemove.has(f.id));
        project = { ...project, folder_count: folders.length };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/folders/${q2Id}`] });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    expect(
      await within(main).findByRole("link", { name: "Raw Audio" }),
    ).toBeInTheDocument();

    // Click Delete button for the currently open Folder Q2 in main pane header
    await user.click(within(main).getByRole("button", { name: /delete q2/i }));
    const dialog = screen.getByRole("dialog", { name: /delete folder/i });
    expect(dialog).toHaveTextContent("Q2");
    expect(dialog).toHaveTextContent(
      /all nested folders and items inside it will be permanently deleted/i,
    );

    await user.click(
      within(dialog).getByRole("button", { name: /delete folder/i }),
    );

    // Navigated cleanly to parent Folder "2026"
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete folder/i }),
      ).not.toBeInTheDocument();
    });

    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    await waitFor(() => {
      expect(within(breadcrumbNav).getByText("2026")).toHaveAttribute(
        "aria-current",
        "page",
      );
    });
    expect(within(main).getByRole("link", { name: "Q1" })).toBeInTheDocument();
    expect(
      within(main).queryByRole("link", { name: "Q2" }),
    ).not.toBeInTheDocument();

    const sidebar = screen.getByRole("complementary", {
      name: /project sidebar/i,
    });
    expect(
      within(sidebar).queryByRole("link", { name: "Q2" }),
    ).not.toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "2026" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Back to / confirms folder_count updated from 4 -> 2
    await user.click(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    );
    expect(await screen.findByText("2 Folders")).toBeInTheDocument();
  });

  it("deletes the currently open root Folder and navigates cleanly to /projects/:projectId", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const rootId = "10000000-0000-0000-0000-000000000001";

    let folders: Folder[] = [
      makeFolder({ id: rootId, project_id: projectId, name: "Solo Root" }),
    ];
    let project = makeProject({
      id: projectId,
      name: "Solo Project",
      folder_count: 1,
    });

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.get(apiUrl(`/api/folders/${rootId}`), () => {
        const folder = folders.find((f) => f.id === rootId);
        if (!folder) {
          return HttpResponse.json(
            { detail: "Folder not found." },
            { status: 404 },
          );
        }
        return HttpResponse.json({
          ...folder,
          breadcrumbs: [{ id: rootId, name: "Solo Root" }],
          folders: [],
        });
      }),
      http.delete(apiUrl(`/api/folders/${rootId}`), () => {
        folders = [];
        project = { ...project, folder_count: 0 };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${rootId}`],
    });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    await user.click(
      await within(main).findByRole("button", { name: /delete solo root/i }),
    );
    const dialog = screen.getByRole("dialog", { name: /delete folder/i });
    await user.click(
      within(dialog).getByRole("button", { name: /delete folder/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /delete folder/i }),
      ).not.toBeInTheDocument();
    });

    // Navigated cleanly to Project root (/projects/:projectId)
    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    await waitFor(() => {
      expect(within(breadcrumbNav).getByText("Solo Project")).toHaveAttribute(
        "aria-current",
        "page",
      );
    });
    expect(
      within(main).getByText(/create a folder to organize this project/i),
    ).toBeInTheDocument();

    const sidebar = screen.getByRole("complementary", {
      name: /project sidebar/i,
    });
    expect(
      within(sidebar).queryByRole("link", { name: "Solo Root" }),
    ).not.toBeInTheDocument();
    expect(
      within(sidebar).getByRole("link", { name: "Solo Project" }),
    ).toHaveAttribute("aria-current", "page");

    // Back to / confirms folder_count updated to 0 Folders
    await user.click(
      within(sidebar).getByRole("link", { name: /back to projects/i }),
    );
    expect(await screen.findByText("0 Folders")).toBeInTheDocument();
  });
});
