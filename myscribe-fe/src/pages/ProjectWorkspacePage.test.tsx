import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import { folderQueryKey, type Folder } from "@/lib/folders";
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
    expect(
      within(main).getByText(
        "Audio sources and transcripts for this Project will appear here once Items are supported.",
      ),
    ).toBeInTheDocument();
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
    expect(
      within(main).getByText(
        "Audio sources and transcripts for this Folder will appear here once Items are supported.",
      ),
    ).toBeInTheDocument();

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
    expect(
      within(main).getByText(
        "Audio sources and transcripts for this Project will appear here once Items are supported.",
      ),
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

  it("renames both the currently open Folder and a child Folder, updating sidebar, breadcrumbs, and main pane, and surfaces validation and 409 Conflict errors", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const parentId = "10000000-0000-0000-0000-000000000001";
    const childAId = "10000000-0000-0000-0000-000000000002";
    const childBId = "10000000-0000-0000-0000-000000000003";

    const project = makeProject({
      id: projectId,
      name: "Research",
      folder_count: 3,
    });
    const folders: Folder[] = [
      makeFolder({ id: parentId, project_id: projectId, name: "Interviews" }),
      makeFolder({
        id: childAId,
        project_id: projectId,
        parent_id: parentId,
        name: "Drafts",
      }),
      makeFolder({
        id: childBId,
        project_id: projectId,
        parent_id: parentId,
        name: "Published",
      }),
    ];
    const patchRequests: Array<{ id: string; body: Record<string, unknown> }> =
      [];

    function getFolderDetail(targetId: string) {
      const target = folders.find((f) => f.id === targetId);
      if (!target) return null;
      const breadcrumbs = [];
      let cursor: Folder | undefined = target;
      while (cursor) {
        breadcrumbs.unshift({ id: cursor.id, name: cursor.name });
        cursor = cursor.parent_id
          ? folders.find((f) => f.id === cursor?.parent_id)
          : undefined;
      }
      return {
        ...target,
        breadcrumbs,
        folders: folders.filter((f) => f.parent_id === targetId),
      };
    }

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.get(apiUrl("/api/folders/:folderId"), ({ params }) => {
        const detail = getFolderDetail(String(params.folderId));
        if (!detail) {
          return HttpResponse.json(
            { detail: "Folder not found." },
            { status: 404 },
          );
        }
        return HttpResponse.json(detail);
      }),
      http.patch(
        apiUrl("/api/folders/:folderId"),
        async ({ params, request }) => {
          const targetId = String(params.folderId);
          const body = (await request.json()) as Record<string, unknown>;
          patchRequests.push({ id: targetId, body });

          const target = folders.find((f) => f.id === targetId);
          if (!target) {
            return HttpResponse.json(
              { detail: "Folder not found." },
              { status: 404 },
            );
          }

          const nextName =
            typeof body.name === "string" ? body.name.trim() : target.name;
          const nextParentId =
            "parent_id" in body
              ? (body.parent_id as string | null)
              : target.parent_id;

          const collision = folders.some(
            (f) =>
              f.id !== targetId &&
              f.parent_id === nextParentId &&
              f.name.toLowerCase() === nextName.toLowerCase(),
          );
          if (collision) {
            return HttpResponse.json(
              {
                detail:
                  "A Folder with this name already exists in this location.",
              },
              { status: 409 },
            );
          }

          target.name = nextName;
          target.parent_id = nextParentId;
          return HttpResponse.json(target);
        },
      ),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${parentId}`],
    });

    const sidebar = await screen.findByRole("complementary", {
      name: /project sidebar/i,
    });
    const main = screen.getByRole("main");
    await within(main).findByRole("link", { name: "Drafts" });

    // 1. Rename currently open Folder ("Interviews") via header action
    await user.click(within(main).getByRole("button", { name: /^rename$/i }));
    const renameCurrentDialog = screen.getByRole("dialog", {
      name: /rename folder/i,
    });
    const currentNameInput =
      within(renameCurrentDialog).getByLabelText(/name/i);
    expect(currentNameInput).toHaveValue("Interviews");

    // Inline validation for empty/whitespace-only
    await user.clear(currentNameInput);
    await user.type(currentNameInput, "   ");
    await user.click(
      within(renameCurrentDialog).getByRole("button", {
        name: /save changes/i,
      }),
    );
    expect(within(renameCurrentDialog).getByRole("alert")).toHaveTextContent(
      /folder name is required/i,
    );

    // Rename with `/` and whitespace
    await user.clear(currentNameInput);
    await user.type(currentNameInput, "  2026/04 Interviews  ");
    await user.click(
      within(renameCurrentDialog).getByRole("button", {
        name: /save changes/i,
      }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /rename folder/i }),
      ).not.toBeInTheDocument();
    });

    // Omitted parent_id when only renaming
    expect(patchRequests[0]).toEqual({
      id: parentId,
      body: { name: "2026/04 Interviews" },
    });

    // Breadcrumbs and sidebar tree update immediately
    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      await within(breadcrumbNav).findByText("2026/04 Interviews"),
    ).toBeInTheDocument();
    expect(
      await within(sidebar).findByRole("link", { name: "2026/04 Interviews" }),
    ).toBeInTheDocument();

    // 2. Rename child Folder ("Drafts") via card action, hitting 409 Conflict first
    await user.click(
      within(main).getByRole("button", { name: /rename drafts/i }),
    );
    const renameChildDialog = screen.getByRole("dialog", {
      name: /rename folder/i,
    });
    const childNameInput = within(renameChildDialog).getByLabelText(/name/i);
    await user.clear(childNameInput);
    await user.type(childNameInput, "published");
    await user.click(
      within(renameChildDialog).getByRole("button", { name: /save changes/i }),
    );

    expect(
      await within(renameChildDialog).findByRole("alert"),
    ).toHaveTextContent(
      "A Folder with this name already exists in this location.",
    );
    // Dialog stays open and existing child name is uncorrupted
    expect(renameChildDialog).toBeInTheDocument();
    expect(within(main).getByText("Drafts")).toBeInTheDocument();

    // Now rename to a valid non-conflicting name
    await user.clear(childNameInput);
    await user.type(childNameInput, "Rough Drafts");
    await user.click(
      within(renameChildDialog).getByRole("button", { name: /save changes/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /rename folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(
      await within(main).findByRole("link", { name: "Rough Drafts" }),
    ).toBeInTheDocument();
    expect(
      within(main).queryByRole("link", { name: "Drafts" }),
    ).not.toBeInTheDocument();
  });

  it("moves a Folder to another Folder and to Project root via Move to… dialog, disables self and descendants, and updates sidebar, breadcrumbs, and main pane", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const alphaId = "10000000-0000-0000-0000-000000000001";
    const betaId = "10000000-0000-0000-0000-000000000002";
    const childId = "10000000-0000-0000-0000-000000000003";
    const grandchildId = "10000000-0000-0000-0000-000000000004";

    const project = makeProject({
      id: projectId,
      name: "Client Work",
      folder_count: 4,
    });
    const folders: Folder[] = [
      makeFolder({ id: alphaId, project_id: projectId, name: "Alpha" }),
      makeFolder({ id: betaId, project_id: projectId, name: "Beta" }),
      makeFolder({
        id: childId,
        project_id: projectId,
        parent_id: alphaId,
        name: "Sessions",
      }),
      makeFolder({
        id: grandchildId,
        project_id: projectId,
        parent_id: childId,
        name: "Raw",
      }),
    ];
    const patchRequests: Array<{ id: string; body: Record<string, unknown> }> =
      [];

    function getFolderDetail(targetId: string) {
      const target = folders.find((f) => f.id === targetId);
      if (!target) return null;
      const breadcrumbs = [];
      let cursor: Folder | undefined = target;
      while (cursor) {
        breadcrumbs.unshift({ id: cursor.id, name: cursor.name });
        cursor = cursor.parent_id
          ? folders.find((f) => f.id === cursor?.parent_id)
          : undefined;
      }
      return {
        ...target,
        breadcrumbs,
        folders: folders.filter((f) => f.parent_id === targetId),
      };
    }

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.get(apiUrl("/api/folders/:folderId"), ({ params }) => {
        const detail = getFolderDetail(String(params.folderId));
        if (!detail) {
          return HttpResponse.json(
            { detail: "Folder not found." },
            { status: 404 },
          );
        }
        return HttpResponse.json(detail);
      }),
      http.patch(
        apiUrl("/api/folders/:folderId"),
        async ({ params, request }) => {
          const targetId = String(params.folderId);
          const body = (await request.json()) as Record<string, unknown>;
          patchRequests.push({ id: targetId, body });

          const target = folders.find((f) => f.id === targetId);
          if (!target) {
            return HttpResponse.json(
              { detail: "Folder not found." },
              { status: 404 },
            );
          }

          if ("parent_id" in body) {
            target.parent_id = body.parent_id as string | null;
          }
          if (typeof body.name === "string") {
            target.name = body.name.trim();
          }
          return HttpResponse.json(target);
        },
      ),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${alphaId}`],
    });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    await within(main).findByRole("link", { name: "Sessions" });

    // 1. Open Move to… for child Folder "Sessions" (which has descendant "Raw")
    await user.click(
      within(main).getByRole("button", { name: /move sessions/i }),
    );
    const moveDialog = screen.getByRole("dialog", { name: /move folder/i });

    // Self ("Sessions") and descendant ("Raw") are disabled; Project root, Alpha, Beta are enabled
    expect(
      within(moveDialog).getByRole("radio", { name: /client work/i }),
    ).toBeEnabled();
    expect(
      within(moveDialog).getByRole("radio", { name: /^alpha/i }),
    ).toBeEnabled();
    expect(
      within(moveDialog).getByRole("radio", { name: /^beta/i }),
    ).toBeEnabled();
    expect(
      within(moveDialog).getByRole("radio", { name: /^sessions/i }),
    ).toBeDisabled();
    expect(
      within(moveDialog).getByRole("radio", { name: /^raw/i }),
    ).toBeDisabled();

    // Move "Sessions" into "Beta"
    await user.click(within(moveDialog).getByRole("radio", { name: /^beta/i }));
    await user.click(
      within(moveDialog).getByRole("button", { name: /move here/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /move folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(patchRequests[0]).toEqual({
      id: childId,
      body: { parent_id: betaId },
    });

    // "Sessions" is no longer a child of Alpha in the main pane
    await waitFor(() => {
      expect(
        within(main).queryByRole("link", { name: "Sessions" }),
      ).not.toBeInTheDocument();
    });

    // Navigate into Beta -> Sessions via sidebar/main pane
    const sidebar = screen.getByRole("complementary", {
      name: /project sidebar/i,
    });
    await user.click(within(sidebar).getByRole("link", { name: "Beta" }));
    const sessionsLink = await within(main).findByRole("link", {
      name: "Sessions",
    });
    await user.click(sessionsLink);

    // Breadcrumbs show Client Work > Beta > Sessions
    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      await within(breadcrumbNav).findByRole("link", { name: "Beta" }),
    ).toBeInTheDocument();

    // 2. Move currently open Folder ("Sessions") to Project root via header Move to… button
    await user.click(within(main).getByRole("button", { name: /move to/i }));
    const moveCurrentDialog = screen.getByRole("dialog", {
      name: /move folder/i,
    });
    await user.click(
      within(moveCurrentDialog).getByRole("radio", { name: /client work/i }),
    );
    await user.click(
      within(moveCurrentDialog).getByRole("button", { name: /move here/i }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /move folder/i }),
      ).not.toBeInTheDocument();
    });

    expect(patchRequests[1]).toEqual({
      id: childId,
      body: { parent_id: null },
    });

    // Breadcrumbs update immediately: Beta is no longer an ancestor
    await waitFor(() => {
      expect(
        within(breadcrumbNav).queryByRole("link", { name: "Beta" }),
      ).not.toBeInTheDocument();
    });
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Client Work" }),
    ).toBeInTheDocument();
  });

  it("displays 409 Conflict and cycle errors in Move to… dialog without corrupting UI state", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const alphaId = "10000000-0000-0000-0000-000000000001";
    const betaId = "10000000-0000-0000-0000-000000000002";
    const notesInAlphaId = "10000000-0000-0000-0000-000000000003";
    const notesInBetaId = "10000000-0000-0000-0000-000000000004";

    const project = makeProject({
      id: projectId,
      name: "Podcast",
      folder_count: 4,
    });
    const folders: Folder[] = [
      makeFolder({ id: alphaId, project_id: projectId, name: "Alpha" }),
      makeFolder({ id: betaId, project_id: projectId, name: "Beta" }),
      makeFolder({
        id: notesInAlphaId,
        project_id: projectId,
        parent_id: alphaId,
        name: "Notes",
      }),
      makeFolder({
        id: notesInBetaId,
        project_id: projectId,
        parent_id: betaId,
        name: "notes",
      }),
    ];

    let returnCycleError = false;

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json(folders),
      ),
      http.get(apiUrl(`/api/folders/${alphaId}`), () =>
        HttpResponse.json({
          ...folders[0],
          breadcrumbs: [{ id: alphaId, name: "Alpha" }],
          folders: [folders[2]],
        }),
      ),
      http.patch(apiUrl(`/api/folders/${notesInAlphaId}`), () => {
        if (returnCycleError) {
          return HttpResponse.json(
            {
              detail:
                "Cannot move a Folder into itself or one of its descendants.",
            },
            { status: 400 },
          );
        }
        return HttpResponse.json(
          {
            detail: "A Folder with this name already exists in this location.",
          },
          { status: 409 },
        );
      }),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${alphaId}`],
    });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");
    await within(main).findByRole("link", { name: "Notes" });

    // Open Move to… for "Notes" and try moving into "Beta" (where "notes" exists) -> 409
    await user.click(within(main).getByRole("button", { name: /move notes/i }));
    const moveDialog = screen.getByRole("dialog", { name: /move folder/i });
    await user.click(within(moveDialog).getByRole("radio", { name: /^beta/i }));
    await user.click(
      within(moveDialog).getByRole("button", { name: /move here/i }),
    );

    expect(await within(moveDialog).findByRole("alert")).toHaveTextContent(
      "A Folder with this name already exists in this location.",
    );
    expect(moveDialog).toBeInTheDocument();

    // Simulate backend cycle error (400) -> displayed clearly in dialog
    returnCycleError = true;
    await user.click(
      within(moveDialog).getByRole("radio", { name: /podcast/i }),
    );
    await user.click(
      within(moveDialog).getByRole("button", { name: /move here/i }),
    );

    expect(await within(moveDialog).findByRole("alert")).toHaveTextContent(
      "Cannot move a Folder into itself or one of its descendants.",
    );

    // Closing dialog leaves "Notes" intact under Alpha
    await user.click(
      within(moveDialog).getByRole("button", { name: /cancel/i }),
    );
    expect(
      within(main).getByRole("link", { name: "Notes" }),
    ).toBeInTheDocument();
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

  it("renders a clear not-found state with a link back to / for a non-UUID Project URL (422)", async () => {
    server.use(
      http.get(apiUrl("/api/projects/bad-id"), () =>
        HttpResponse.json(
          {
            detail: [
              {
                type: "uuid_parsing",
                loc: ["path", "project_id"],
                msg: "Input should be a valid UUID",
              },
            ],
          },
          { status: 422 },
        ),
      ),
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([])),
    );

    renderApp({ initialEntries: ["/projects/bad-id"] });

    expect(
      await screen.findByRole("heading", { name: /project not found/i }),
    ).toBeInTheDocument();

    const backLink = screen.getByRole("link", { name: /back to projects/i });
    expect(backLink).toHaveAttribute("href", "/");
  });

  it("renders a clear not-found state with a link back to / for a non-UUID Folder URL (422)", async () => {
    const projectId = "00000000-0000-0000-0000-000000000001";
    const project = makeProject({ id: projectId, name: "Valid Project" });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl("/api/folders/bad-id"), () =>
        HttpResponse.json(
          {
            detail: [
              {
                type: "uuid_parsing",
                loc: ["path", "folder_id"],
                msg: "Input should be a valid UUID",
              },
            ],
          },
          { status: 422 },
        ),
      ),
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/folders/bad-id`] });

    expect(
      await screen.findByRole("heading", { name: /folder not found/i }),
    ).toBeInTheDocument();

    const backLink = screen.getByRole("link", { name: /back to projects/i });
    expect(backLink).toHaveAttribute("href", "/");
  });

  it("purges cached detail queries for a deleted Folder and all of its descendants", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const parentId = "10000000-0000-0000-0000-000000000001";
    const childId = "10000000-0000-0000-0000-000000000002";
    const grandchildId = "10000000-0000-0000-0000-000000000003";

    let folders: Folder[] = [
      makeFolder({ id: parentId, project_id: projectId, name: "Parent" }),
      makeFolder({
        id: childId,
        project_id: projectId,
        parent_id: parentId,
        name: "Child",
      }),
      makeFolder({
        id: grandchildId,
        project_id: projectId,
        parent_id: childId,
        name: "Grandchild",
      }),
    ];
    let project = makeProject({
      id: projectId,
      name: "Archive",
      folder_count: 3,
    });

    function buildDetail(id: string) {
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
        folders: folders.filter((f) => f.parent_id === id),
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
        const detail = buildDetail(String(params.folderId));
        if (!detail) {
          return HttpResponse.json(
            { detail: "Folder not found." },
            { status: 404 },
          );
        }
        return HttpResponse.json(detail);
      }),
      http.delete(apiUrl(`/api/folders/${parentId}`), () => {
        folders = [];
        project = { ...project, folder_count: 0 };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { queryClient } = renderApp({
      initialEntries: [`/projects/${projectId}/folders/${parentId}`],
    });

    await screen.findByRole("complementary", { name: /project sidebar/i });
    const main = screen.getByRole("main");

    // Visit Child and Grandchild so their detail queries are cached
    await user.click(await within(main).findByRole("link", { name: "Child" }));
    await user.click(
      await within(main).findByRole("link", { name: "Grandchild" }),
    );
    await waitFor(() => {
      expect(queryClient.getQueryData(folderQueryKey(parentId))).toBeDefined();
      expect(queryClient.getQueryData(folderQueryKey(childId))).toBeDefined();
      expect(
        queryClient.getQueryData(folderQueryKey(grandchildId)),
      ).toBeDefined();
    });

    // Navigate back to Project root and delete Parent
    const breadcrumbNav = within(main).getByRole("navigation", {
      name: /breadcrumb/i,
    });
    await user.click(
      within(breadcrumbNav).getByRole("link", { name: "Archive" }),
    );

    await user.click(
      await within(main).findByRole("button", { name: /delete parent/i }),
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

    // Deleted Folder and all of its descendants must be purged from the detail cache
    expect(queryClient.getQueryData(folderQueryKey(parentId))).toBeUndefined();
    expect(queryClient.getQueryData(folderQueryKey(childId))).toBeUndefined();
    expect(
      queryClient.getQueryData(folderQueryKey(grandchildId)),
    ).toBeUndefined();
  });
});
