import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { apiUrl } from "@/lib/api";
import type { Folder, FolderDetail } from "@/lib/folders";
import { itemQueryKey, type Item, type ItemDetail } from "@/lib/items";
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

function makeItem(
  overrides: Partial<Item> & { id: string; project_id: string; name: string },
): Item {
  return {
    folder_id: null,
    language: "id",
    duration_seconds: 125,
    status: "completed",
    progress: 100,
    error_message: null,
    audio_original_extension: ".mp3",
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    ...overrides,
  };
}

function makeItemDetail(
  overrides: Partial<ItemDetail> & {
    id: string;
    project_id: string;
    name: string;
  },
): ItemDetail {
  return {
    ...makeItem(overrides),
    breadcrumbs: [],
    segments: [],
    ...overrides,
  };
}

function toItemSummary(detail: ItemDetail): Item {
  const summary: Partial<ItemDetail> = { ...detail };
  delete summary.breadcrumbs;
  delete summary.segments;
  return summary as Item;
}

describe("ItemDetailPage navigation, layout, and breadcrumbs", () => {
  it("opens a nested Item from the Items table inside ProjectWorkspaceLayout with FolderTree highlight and clickable breadcrumbs", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000101";
    const parentFolderId = "10000000-0000-0000-0000-000000000101";
    const childFolderId = "10000000-0000-0000-0000-000000000102";
    const itemId = "20000000-0000-0000-0000-000000000101";

    const project = makeProject({
      id: projectId,
      name: "Client Interviews",
      folder_count: 2,
      item_count: 1,
    });
    const parentFolder = makeFolder({
      id: parentFolderId,
      project_id: projectId,
      name: "Season 1",
    });
    const childFolder = makeFolder({
      id: childFolderId,
      project_id: projectId,
      parent_id: parentFolderId,
      name: "Raw",
    });
    const childFolderDetail: FolderDetail = {
      ...childFolder,
      breadcrumbs: [
        { id: parentFolderId, name: "Season 1" },
        { id: childFolderId, name: "Raw" },
      ],
      folders: [],
    };
    const parentFolderDetail: FolderDetail = {
      ...parentFolder,
      breadcrumbs: [{ id: parentFolderId, name: "Season 1" }],
      folders: [childFolder],
    };

    const item = makeItem({
      id: itemId,
      project_id: projectId,
      folder_id: childFolderId,
      name: "Episode 01",
      language: "en",
      duration_seconds: 125,
      status: "completed",
      progress: 100,
    });
    const itemDetail = makeItemDetail({
      ...item,
      breadcrumbs: [
        { id: parentFolderId, name: "Season 1" },
        { id: childFolderId, name: "Raw" },
      ],
      segments: [],
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([parentFolder, childFolder]),
      ),
      http.get(apiUrl(`/api/folders/${childFolderId}`), () =>
        HttpResponse.json(childFolderDetail),
      ),
      http.get(apiUrl(`/api/folders/${parentFolderId}`), () =>
        HttpResponse.json(parentFolderDetail),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), ({ request }) => {
        const folderParam = new URL(request.url).searchParams.get("folder_id");
        if (folderParam === childFolderId) {
          return HttpResponse.json([item]);
        }
        return HttpResponse.json([]);
      }),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        HttpResponse.json(itemDetail),
      ),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${childFolderId}`],
    });

    // Click the Item link in the Items table
    const table = await screen.findByRole("table", { name: /items/i });
    const itemLink = within(table).getByRole("link", { name: "Episode 01" });
    expect(itemLink).toHaveAttribute(
      "href",
      `/projects/${projectId}/items/${itemId}`,
    );
    await user.click(itemLink);

    // Breadcrumbs: Project > Season 1 > Raw > Episode 01
    const breadcrumbNav = await screen.findByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      await within(breadcrumbNav).findByText("Episode 01"),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Client Interviews" }),
    ).toHaveAttribute("href", `/projects/${projectId}`);
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Season 1" }),
    ).toHaveAttribute(
      "href",
      `/projects/${projectId}/folders/${parentFolderId}`,
    );
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Raw" }),
    ).toHaveAttribute(
      "href",
      `/projects/${projectId}/folders/${childFolderId}`,
    );

    // Sidebar FolderTree highlights the Item's parent Folder ("Raw")
    const folderTree = screen.getByRole("navigation", { name: /folder tree/i });
    expect(
      within(folderTree).getByRole("link", { name: "Raw" }),
    ).toHaveAttribute("aria-current", "page");

    // Metadata: title, duration, language, status
    expect(
      screen.getByRole("heading", { name: "Episode 01" }),
    ).toBeInTheDocument();
    expect(screen.getByText("02:05")).toBeInTheDocument();
    expect(screen.getByText("English")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();

    // Clicking an ancestor Folder breadcrumb navigates back to that Folder
    await user.click(
      within(breadcrumbNav).getByRole("link", { name: "Season 1" }),
    );
    expect(
      await screen.findByRole("heading", { name: /folders/i }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: /breadcrumb/i })).getByText(
        "Season 1",
      ),
    ).toHaveAttribute("aria-current", "page");
  });

  it("highlights Project root in FolderTree and renders Project > Item breadcrumbs for a root Item", async () => {
    const projectId = "00000000-0000-0000-0000-000000000102";
    const itemId = "20000000-0000-0000-0000-000000000102";

    const project = makeProject({
      id: projectId,
      name: "Root Archive",
      item_count: 1,
    });
    const rootItemDetail = makeItemDetail({
      id: itemId,
      project_id: projectId,
      folder_id: null,
      name: "Root Clip",
      language: "id",
      duration_seconds: 45,
      status: "completed",
      progress: 100,
      breadcrumbs: [],
      segments: [],
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        HttpResponse.json(rootItemDetail),
      ),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/items/${itemId}`],
    });

    const breadcrumbNav = await screen.findByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(await within(breadcrumbNav).findByText("Root Clip")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(breadcrumbNav).getByRole("link", { name: "Root Archive" }),
    ).toHaveAttribute("href", `/projects/${projectId}`);

    const folderTree = screen.getByRole("navigation", { name: /folder tree/i });
    expect(
      within(folderTree).getByRole("link", { name: "Root Archive" }),
    ).toHaveAttribute("aria-current", "page");

    expect(screen.getByText("00:45")).toBeInTheDocument();
    expect(screen.getByText("Indonesian")).toBeInTheDocument();
  });
});

describe("ItemDetailPage Not Found handling", () => {
  it("renders a clean Not Found view for unknown Item (404), malformed UUID (422), cross-project mismatch, and unknown Project", async () => {
    const projectAId = "00000000-0000-0000-0000-000000000201";
    const projectBId = "00000000-0000-0000-0000-000000000202";
    const missingItemId = "20000000-0000-0000-0000-000000000299";
    const otherProjectItemId = "20000000-0000-0000-0000-000000000202";

    const projectA = makeProject({ id: projectAId, name: "Project A" });
    const otherProjectItem = makeItemDetail({
      id: otherProjectItemId,
      project_id: projectBId,
      name: "Belongs To B",
    });

    server.use(
      http.get(apiUrl(`/api/projects/${projectAId}`), () =>
        HttpResponse.json(projectA),
      ),
      http.get(apiUrl(`/api/projects/${projectAId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/not-a-uuid`), () =>
        HttpResponse.json(
          { detail: [{ msg: "Input should be a valid UUID" }] },
          { status: 422 },
        ),
      ),
      http.get(apiUrl(`/api/items/${missingItemId}`), () =>
        HttpResponse.json({ detail: "Item not found." }, { status: 404 }),
      ),
      http.get(apiUrl(`/api/items/not-a-uuid`), () =>
        HttpResponse.json(
          { detail: [{ msg: "Input should be a valid UUID" }] },
          { status: 422 },
        ),
      ),
      http.get(apiUrl(`/api/items/${otherProjectItemId}`), () =>
        HttpResponse.json(otherProjectItem),
      ),
    );

    // 1. 404 unknown Item
    const first = renderApp({
      initialEntries: [`/projects/${projectAId}/items/${missingItemId}`],
    });
    expect(
      await screen.findByRole("heading", { name: /item not found/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to projects/i }),
    ).toHaveAttribute("href", "/");
    first.unmount();

    // 2. 422 malformed Item UUID
    const second = renderApp({
      initialEntries: [`/projects/${projectAId}/items/not-a-uuid`],
    });
    expect(
      await screen.findByRole("heading", { name: /item not found/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to projects/i }),
    ).toHaveAttribute("href", "/");
    second.unmount();

    // 3. Cross-project Item URL mismatch
    const third = renderApp({
      initialEntries: [`/projects/${projectAId}/items/${otherProjectItemId}`],
    });
    expect(
      await screen.findByRole("heading", { name: /item not found/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to projects/i }),
    ).toHaveAttribute("href", "/");
    third.unmount();

    // 4. 422 malformed Project UUID
    renderApp({
      initialEntries: [`/projects/not-a-uuid/items/${missingItemId}`],
    });
    expect(
      await screen.findByRole("heading", { name: /project not found/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to projects/i }),
    ).toHaveAttribute("href", "/");
  });
});

describe("ItemDetailPage live status and Transcript preview", () => {
  it("polls while Queued or Transcribing, shows live percentage progress, then renders ordered timestamped Segments once Completed", async () => {
    const projectId = "00000000-0000-0000-0000-000000000301";
    const itemId = "20000000-0000-0000-0000-000000000301";
    const project = makeProject({ id: projectId, name: "Live Project" });
    const base = {
      id: itemId,
      project_id: projectId,
      name: "Live Interview",
    };

    const snapshots: ItemDetail[] = [
      makeItemDetail({ ...base, status: "queued", progress: 0 }),
      makeItemDetail({ ...base, status: "transcribing", progress: 42 }),
      makeItemDetail({
        ...base,
        status: "completed",
        progress: 100,
        segments: [
          {
            id: "30000000-0000-0000-0000-000000000001",
            position: 0,
            start_time: 0,
            end_time: 4.2,
            text: "Welcome everyone.",
          },
          {
            id: "30000000-0000-0000-0000-000000000002",
            position: 1,
            start_time: 65.8,
            end_time: 70.1,
            text: "Let us begin.",
          },
          {
            id: "30000000-0000-0000-0000-000000000003",
            position: 2,
            start_time: 3661.4,
            end_time: 3665,
            text: "Closing remarks.",
          },
        ],
      }),
    ];

    let pollCount = 0;
    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () => {
        const index = Math.min(pollCount, snapshots.length - 1);
        pollCount += 1;
        return HttpResponse.json(snapshots[index]);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

    expect(await screen.findByText("Queued")).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: /transcript/i }),
    ).not.toBeInTheDocument();

    expect(
      await screen.findByText("Transcribing 42%", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: /transcription progress/i }),
    ).toBeInTheDocument();

    const transcript = await screen.findByRole(
      "list",
      { name: /transcript/i },
      { timeout: 3000 },
    );
    const segments = within(transcript).getAllByRole("listitem");
    expect(segments).toHaveLength(3);
    expect(segments[0]).toHaveTextContent("00:00");
    expect(segments[0]).toHaveTextContent("Welcome everyone.");
    expect(segments[1]).toHaveTextContent("01:05");
    expect(segments[1]).toHaveTextContent("Let us begin.");
    expect(segments[2]).toHaveTextContent("01:01:01");
    expect(segments[2]).toHaveTextContent("Closing remarks.");
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

    // No audio player on the Item page
    expect(document.querySelector("audio")).toBeNull();

    // Polling stops once the Item reaches a terminal state
    const countAtTerminal = pollCount;
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(pollCount).toBe(countAtTerminal);
  }, 10000);

  it("shows the failure message with Retry when Failed, re-queues on Retry, and renders an empty-transcript message when no Segments exist", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000302";
    const itemId = "20000000-0000-0000-0000-000000000302";
    const project = makeProject({ id: projectId, name: "Retry Project" });
    const base = { id: itemId, project_id: projectId, name: "Broken Take" };

    let current: ItemDetail = makeItemDetail({
      ...base,
      status: "failed",
      progress: 0,
      error_message: "Audio decode failed",
    });
    const retried: string[] = [];
    let pollsAfterRetry = 0;

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () => {
        if (retried.length > 0) {
          pollsAfterRetry += 1;
          if (pollsAfterRetry > 1) {
            current = makeItemDetail({
              ...base,
              status: "completed",
              progress: 100,
              segments: [],
            });
          }
        }
        return HttpResponse.json(current);
      }),
      http.post(apiUrl(`/api/items/${itemId}/retry`), () => {
        retried.push(itemId);
        current = makeItemDetail({ ...base, status: "queued", progress: 0 });
        return HttpResponse.json(toItemSummary(current));
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

    expect(await screen.findByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Audio decode failed");

    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(retried).toEqual([itemId]);

    expect(await screen.findByText("Queued")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /retry/i }),
    ).not.toBeInTheDocument();

    expect(
      await screen.findByText(/no speech was detected/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: /transcript/i }),
    ).not.toBeInTheDocument();
  }, 10000);
});

describe("ItemDetailPage Item actions", () => {
  it("downloads the Audio Source and renames the Item from the Item page", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000401";
    const itemId = "20000000-0000-0000-0000-000000000401";
    const project = makeProject({ id: projectId, name: "Actions Project" });
    let current = makeItemDetail({
      id: itemId,
      project_id: projectId,
      name: "Initial Recording",
      status: "transcribing",
      progress: 10,
      audio_original_extension: ".wav",
    });

    const downloadedAnchors: Array<{ href: string; download: string }> = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-audio-url");
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedAnchors.push({ href: this.href, download: this.download });
      });

    try {
      server.use(
        http.get(apiUrl(`/api/projects/${projectId}`), () =>
          HttpResponse.json(project),
        ),
        http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
          HttpResponse.json([]),
        ),
        http.get(apiUrl(`/api/items/${itemId}`), () =>
          HttpResponse.json(current),
        ),
        http.get(apiUrl(`/api/items/${itemId}/audio`), () => {
          const filename = `${current.name}${current.audio_original_extension}`;
          return new HttpResponse(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: {
              "Content-Type": "audio/wav",
              "Content-Disposition": `attachment; filename*=utf-8''${encodeURIComponent(filename)}`,
            },
          });
        }),
        http.patch(apiUrl(`/api/items/${itemId}`), async ({ request }) => {
          const body = (await request.json()) as { name: string };
          current = { ...current, name: body.name };
          return HttpResponse.json(toItemSummary(current));
        }),
      );

      renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

      expect(
        await screen.findByRole("heading", { name: "Initial Recording" }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /download audio/i }));
      await waitFor(() => {
        expect(downloadedAnchors).toHaveLength(1);
      });
      expect(downloadedAnchors[0]).toEqual({
        href: "blob:mock-audio-url",
        download: "Initial Recording.wav",
      });

      await user.click(screen.getByRole("button", { name: /^rename$/i }));
      const dialog = await screen.findByRole("dialog", {
        name: /rename item/i,
      });
      const nameInput = within(dialog).getByLabelText(/^name$/i);
      await user.clear(nameInput);
      await user.type(nameInput, "Final Cut");
      await user.click(
        within(dialog).getByRole("button", { name: /save changes/i }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(
        await screen.findByRole("heading", { name: "Final Cut" }),
      ).toBeInTheDocument();
      const breadcrumbNav = screen.getByRole("navigation", {
        name: /breadcrumb/i,
      });
      expect(within(breadcrumbNav).getByText("Final Cut")).toHaveAttribute(
        "aria-current",
        "page",
      );
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it("confirms Delete for a nested Item, purges its cache, and navigates back to the parent Folder", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000402";
    const folderId = "10000000-0000-0000-0000-000000000402";
    const itemId = "20000000-0000-0000-0000-000000000402";
    const project = makeProject({
      id: projectId,
      name: "Delete Project",
      folder_count: 1,
      item_count: 1,
    });
    const folder = makeFolder({
      id: folderId,
      project_id: projectId,
      name: "Interviews",
    });
    const folderDetail: FolderDetail = {
      ...folder,
      breadcrumbs: [{ id: folderId, name: "Interviews" }],
      folders: [],
    };
    const itemDetail = makeItemDetail({
      id: itemId,
      project_id: projectId,
      folder_id: folderId,
      name: "Doomed Clip",
      breadcrumbs: [{ id: folderId, name: "Interviews" }],
    });
    const deletedIds: string[] = [];

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([folder]),
      ),
      http.get(apiUrl(`/api/folders/${folderId}`), () =>
        HttpResponse.json(folderDetail),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        deletedIds.includes(itemId)
          ? HttpResponse.json({ detail: "Item not found." }, { status: 404 })
          : HttpResponse.json(itemDetail),
      ),
      http.delete(apiUrl(`/api/items/${itemId}`), () => {
        deletedIds.push(itemId);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { queryClient } = renderApp({
      initialEntries: [`/projects/${projectId}/items/${itemId}`],
    });

    expect(
      await screen.findByRole("heading", { name: "Doomed Clip" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^delete$/i }));
    const dialog = await screen.findByRole("dialog", { name: /delete item/i });
    expect(dialog).toHaveTextContent("Doomed Clip");
    await user.click(
      within(dialog).getByRole("button", { name: /delete item/i }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(deletedIds).toEqual([itemId]);

    // Lands on the parent Folder view
    const breadcrumbNav = await screen.findByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      await within(breadcrumbNav).findByText("Interviews"),
    ).toHaveAttribute("aria-current", "page");
    expect(
      await screen.findByRole("heading", { name: /folders/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /item not found/i }),
    ).not.toBeInTheDocument();
    expect(queryClient.getQueryData(itemQueryKey(itemId))).toBeUndefined();
  });

  it("confirms Delete for a root Item and navigates back to the Project root", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000403";
    const itemId = "20000000-0000-0000-0000-000000000403";
    const project = makeProject({ id: projectId, name: "Root Delete Project" });
    const itemDetail = makeItemDetail({
      id: itemId,
      project_id: projectId,
      name: "Root Doomed",
    });
    const deletedIds: string[] = [];

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        HttpResponse.json(itemDetail),
      ),
      http.delete(apiUrl(`/api/items/${itemId}`), () => {
        deletedIds.push(itemId);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

    expect(
      await screen.findByRole("heading", { name: "Root Doomed" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^delete$/i }));
    const dialog = await screen.findByRole("dialog", { name: /delete item/i });
    await user.click(
      within(dialog).getByRole("button", { name: /delete item/i }),
    );

    await waitFor(() => {
      expect(deletedIds).toEqual([itemId]);
    });
    expect(
      await screen.findByText(
        /upload an audio source to create your first item in this project/i,
      ),
    ).toBeInTheDocument();
    const breadcrumbNav = screen.getByRole("navigation", {
      name: /breadcrumb/i,
    });
    expect(
      within(breadcrumbNav).getByText("Root Delete Project"),
    ).toHaveAttribute("aria-current", "page");
  });
});

describe("ItemDetailPage Transcript editing", () => {
  it("reveals Save Changes and Cancel when editing or removing Segments, and Cancel reverts without saving", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000501";
    const itemId = "20000000-0000-0000-0000-000000000501";
    const project = makeProject({ id: projectId, name: "Edit Project" });
    const itemDetail = makeItemDetail({
      id: itemId,
      project_id: projectId,
      name: "Editable Clip",
      status: "completed",
      progress: 100,
      segments: [
        {
          id: "30000000-0000-0000-0000-000000000501",
          position: 0,
          start_time: 0,
          end_time: 3,
          text: "First segment.",
        },
        {
          id: "30000000-0000-0000-0000-000000000502",
          position: 1,
          start_time: 4,
          end_time: 8,
          text: "Second segment.",
        },
      ],
    });

    let patchCalls = 0;
    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        HttpResponse.json(itemDetail),
      ),
      http.patch(apiUrl(`/api/items/${itemId}/transcript`), () => {
        patchCalls += 1;
        return HttpResponse.json(itemDetail);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

    const transcript = await screen.findByRole("list", { name: /transcript/i });
    const textboxes = within(transcript).getAllByRole("textbox");
    expect(textboxes).toHaveLength(2);
    expect(textboxes[0]).toHaveValue("First segment.");
    expect(textboxes[1]).toHaveValue("Second segment.");

    // Save Changes and Cancel are hidden before any edits
    expect(
      screen.queryByRole("button", { name: /save changes/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^cancel$/i }),
    ).not.toBeInTheDocument();

    // Edit first segment
    await user.clear(textboxes[0]);
    await user.type(textboxes[0], "Edited first segment.");

    expect(
      screen.getByRole("button", { name: /save changes/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^cancel$/i }),
    ).toBeInTheDocument();

    // Remove second segment
    const removeButtons = within(transcript).getAllByRole("button", {
      name: /remove segment/i,
    });
    await user.click(removeButtons[1]);
    expect(within(transcript).getAllByRole("textbox")).toHaveLength(1);

    // Click Cancel to revert all edits without making a PATCH request
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(patchCalls).toBe(0);

    const revertedTextboxes = within(transcript).getAllByRole("textbox");
    expect(revertedTextboxes).toHaveLength(2);
    expect(revertedTextboxes[0]).toHaveValue("First segment.");
    expect(revertedTextboxes[1]).toHaveValue("Second segment.");
    expect(
      screen.queryByRole("button", { name: /save changes/i }),
    ).not.toBeInTheDocument();
  });

  it("persists Save Changes, surfaces save errors without losing edits, and transitions to empty state when all Segments are removed", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000502";
    const itemId = "20000000-0000-0000-0000-000000000502";
    const project = makeProject({ id: projectId, name: "Save Project" });

    let currentDetail = makeItemDetail({
      id: itemId,
      project_id: projectId,
      name: "Saveable Clip",
      status: "completed",
      progress: 100,
      segments: [
        {
          id: "30000000-0000-0000-0000-000000000511",
          position: 0,
          start_time: 0,
          end_time: 2,
          text: "Um filler",
        },
        {
          id: "30000000-0000-0000-0000-000000000512",
          position: 1,
          start_time: 3,
          end_time: 6,
          text: "Keep me",
        },
      ],
    });

    let failNextSave = true;
    const patchPayloads: Array<{
      segments: Array<{ id: string; text: string }>;
    }> = [];

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/items/${itemId}`), () =>
        HttpResponse.json(currentDetail),
      ),
      http.patch(
        apiUrl(`/api/items/${itemId}/transcript`),
        async ({ request }) => {
          const body = (await request.json()) as {
            segments: Array<{ id: string; text: string }>;
          };
          patchPayloads.push(body);
          if (failNextSave) {
            failNextSave = false;
            return HttpResponse.json(
              { detail: "Failed to persist transcript." },
              { status: 500 },
            );
          }

          const byId = new Map(
            currentDetail.segments.map((segment) => [segment.id, segment]),
          );
          const nextSegments = body.segments
            .map((entry) => {
              const existing = byId.get(entry.id);
              const trimmed = entry.text.trim();
              if (!existing || !trimmed) {
                return null;
              }
              return { ...existing, text: trimmed };
            })
            .filter((entry): entry is NonNullable<typeof entry> =>
              Boolean(entry),
            )
            .map((entry, index) => ({ ...entry, position: index }));

          currentDetail = { ...currentDetail, segments: nextSegments };
          return HttpResponse.json(currentDetail);
        },
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

    const transcript = await screen.findByRole("list", { name: /transcript/i });
    const textboxes = within(transcript).getAllByRole("textbox");

    // Clear first segment to whitespace and update second segment
    await user.clear(textboxes[0]);
    await user.type(textboxes[0], "   ");
    await user.clear(textboxes[1]);
    await user.type(textboxes[1], "  Updated keep me  ");

    // First Save Changes fails -> inline error alert, edits preserved
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to persist transcript.",
    );
    expect(within(transcript).getAllByRole("textbox")[1]).toHaveValue(
      "  Updated keep me  ",
    );

    // Retry Save Changes -> succeeds, drops empty segment, trims remaining
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /save changes/i }),
      ).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const savedTextboxes = within(
      screen.getByRole("list", { name: /transcript/i }),
    ).getAllByRole("textbox");
    expect(savedTextboxes).toHaveLength(1);
    expect(savedTextboxes[0]).toHaveValue("Updated keep me");

    // Remove the last remaining segment and save -> transitions to empty-transcript state
    await user.click(screen.getByRole("button", { name: /remove segment 1/i }));
    expect(
      screen.getByText(/all segments have been removed/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(
      await screen.findByText(/no speech was detected in this audio source/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: /transcript/i }),
    ).not.toBeInTheDocument();
    expect(patchPayloads).toHaveLength(3);
  });
});

describe("ItemDetailPage Export Transcript", () => {
  it("disables Export Transcript when not Completed or when Transcript has unsaved edits, and downloads all checked formats", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000501";
    const itemId = "20000000-0000-0000-0000-000000000501";

    const project = makeProject({
      id: projectId,
      name: "Podcasts",
      item_count: 1,
    });
    let currentItem = makeItemDetail({
      id: itemId,
      project_id: projectId,
      name: "Episode 42",
      status: "transcribing",
      progress: 40,
      segments: [],
    });

    const downloadedAnchors: Array<{ href: string; download: string }> = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-detail-export-url");
    URL.revokeObjectURL = vi.fn();

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedAnchors.push({
          href: this.href,
          download: this.download,
        });
      });

    try {
      server.use(
        http.get(apiUrl(`/api/projects/${projectId}`), () =>
          HttpResponse.json(project),
        ),
        http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
          HttpResponse.json([]),
        ),
        http.get(apiUrl(`/api/items/${itemId}`), () =>
          HttpResponse.json(currentItem),
        ),
        http.get(apiUrl(`/api/items/${itemId}/export`), ({ request }) => {
          const url = new URL(request.url);
          const format = url.searchParams.get("format");
          return new HttpResponse(`exported-${format}`, {
            status: 200,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Content-Disposition": `attachment; filename="Episode 42.${format}"`,
            },
          });
        }),
      );

      renderApp({ initialEntries: [`/projects/${projectId}/items/${itemId}`] });

      const exportButton = await screen.findByRole("button", {
        name: /export transcript/i,
      });
      expect(exportButton).toBeDisabled();

      // Transition to completed with segments on next poll
      currentItem = {
        ...currentItem,
        status: "completed",
        progress: 100,
        segments: [
          {
            id: "30000000-0000-0000-0000-000000000501",
            position: 0,
            start_time: 0,
            end_time: 2.5,
            text: "Hello world.",
          },
        ],
      };

      await waitFor(
        () => {
          expect(exportButton).toBeEnabled();
        },
        { timeout: 3000 },
      );

      // Editing a segment disables Export Transcript and shows save/cancel reminder
      const textbox = await screen.findByRole("textbox");
      await user.type(textbox, " More text.");

      expect(exportButton).toBeDisabled();
      expect(
        screen.getByText(/save or cancel.*before exporting/i),
      ).toBeInTheDocument();

      // Cancelling edits re-enables Export Transcript and clears the reminder
      await user.click(screen.getByRole("button", { name: /^cancel$/i }));
      expect(exportButton).toBeEnabled();
      expect(
        screen.queryByText(/save or cancel.*before exporting/i),
      ).not.toBeInTheDocument();

      // Open Export Transcript modal, check all 3 formats, and download simultaneously
      await user.click(exportButton);
      const dialog = await screen.findByRole("dialog", {
        name: /export transcript/i,
      });

      await user.click(
        within(dialog).getByRole("checkbox", { name: /export as txt/i }),
      );
      await user.click(
        within(dialog).getByRole("checkbox", { name: /export as csv/i }),
      );
      await user.click(
        within(dialog).getByRole("checkbox", { name: /export as srt/i }),
      );
      await user.click(
        within(dialog).getByRole("button", { name: /^download$/i }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      expect(downloadedAnchors.map((a) => a.download).sort()).toEqual([
        "Episode 42.csv",
        "Episode 42.srt",
        "Episode 42.txt",
      ]);
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});
