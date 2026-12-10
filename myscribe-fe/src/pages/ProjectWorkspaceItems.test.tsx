import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import type { Folder, FolderDetail } from "@/lib/folders";
import type { Item } from "@/lib/items";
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
    duration_seconds: 65,
    status: "queued",
    progress: 0,
    error_message: null,
    audio_original_extension: ".mp3",
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    ...overrides,
  };
}

describe("ProjectWorkspacePage Items list", () => {
  it("lists direct root Items with Name, Uploaded, formatted Duration, and Status, and scopes Folder view to that Folder's Items", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const folderId = "10000000-0000-0000-0000-000000000001";

    const project = makeProject({
      id: projectId,
      name: "Client Interviews",
      folder_count: 1,
      item_count: 3,
    });
    const folder = makeFolder({
      id: folderId,
      project_id: projectId,
      name: "Season 1",
    });
    const folderDetail: FolderDetail = {
      ...folder,
      breadcrumbs: [{ id: folderId, name: folder.name }],
      folders: [],
    };

    const rootItems: Item[] = [
      makeItem({
        id: "20000000-0000-0000-0000-000000000002",
        project_id: projectId,
        name: "Long Keynote",
        duration_seconds: 3725, // 1:02:05
        status: "queued",
        created_at: "2026-04-02T14:30:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000001",
        project_id: projectId,
        name: "Intro Clip",
        duration_seconds: 65, // 01:05
        status: "queued",
        created_at: "2026-04-01T09:15:00Z",
      }),
    ];
    const folderItems: Item[] = [
      makeItem({
        id: "20000000-0000-0000-0000-000000000003",
        project_id: projectId,
        folder_id: folderId,
        name: "Episode 1",
        duration_seconds: 9.4, // 00:09
        status: "queued",
        created_at: "2026-04-03T08:00:00Z",
      }),
    ];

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
      http.get(apiUrl(`/api/projects/${projectId}/items`), ({ request }) => {
        const url = new URL(request.url);
        const requestedFolderId = url.searchParams.get("folder_id");
        if (requestedFolderId === folderId) {
          return HttpResponse.json(folderItems);
        }
        if (requestedFolderId === null) {
          return HttpResponse.json(rootItems);
        }
        return HttpResponse.json([], { status: 404 });
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent?.trim());
    expect(headers).toEqual([
      "Name",
      "Uploaded",
      "Duration",
      "Status",
      "Actions",
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const firstRowCells = within(rows[0]).getAllByRole("cell");
    expect(firstRowCells[0]).toHaveTextContent("Long Keynote");
    expect(firstRowCells[1].textContent?.trim()).not.toBe("");
    expect(firstRowCells[2]).toHaveTextContent("1:02:05");
    expect(firstRowCells[3]).toHaveTextContent("Queued");

    const secondRowCells = within(rows[1]).getAllByRole("cell");
    expect(secondRowCells[0]).toHaveTextContent("Intro Clip");
    expect(secondRowCells[1].textContent?.trim()).not.toBe("");
    expect(secondRowCells[2]).toHaveTextContent("01:05");
    expect(secondRowCells[3]).toHaveTextContent("Queued");

    expect(within(table).queryByText("Episode 1")).not.toBeInTheDocument();

    // Navigate into the Folder and confirm only Folder Items are displayed
    const main = screen.getByRole("main");
    await user.click(within(main).getByRole("link", { name: "Season 1" }));

    await waitFor(() => {
      expect(screen.getByText("Episode 1")).toBeInTheDocument();
    });
    const folderTable = screen.getByRole("table", { name: /items/i });
    const folderRows = within(folderTable).getAllByRole("row").slice(1);
    expect(folderRows).toHaveLength(1);
    const folderCells = within(folderRows[0]).getAllByRole("cell");
    expect(folderCells[0]).toHaveTextContent("Episode 1");
    expect(folderCells[2]).toHaveTextContent("00:09");
    expect(folderCells[3]).toHaveTextContent("Queued");
    expect(
      within(folderTable).queryByText("Long Keynote"),
    ).not.toBeInTheDocument();
  });

  it("immediately prepends a newly uploaded Item at the top of the Items table and updates Project item_count", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000010";

    let project = makeProject({
      id: projectId,
      name: "Podcasts",
      folder_count: 0,
      item_count: 1,
    });
    const itemsStore: Item[] = [
      makeItem({
        id: "20000000-0000-0000-0000-000000000010",
        project_id: projectId,
        name: "Older Recording",
        duration_seconds: 120,
        created_at: "2026-04-01T08:00:00Z",
      }),
    ];

    server.use(
      http.get(apiUrl("/api/projects"), () => HttpResponse.json([project])),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
        HttpResponse.json(itemsStore),
      ),
      http.post(
        apiUrl(`/api/projects/${projectId}/items`),
        async ({ request }) => {
          const formData = await request.formData();
          const language = (formData.get("language") as "id" | "en") ?? "id";
          const created = makeItem({
            id: "20000000-0000-0000-0000-000000000011",
            project_id: projectId,
            name: "Newest Upload",
            language,
            duration_seconds: 45,
            status: "queued",
            created_at: "2026-04-05T12:00:00Z",
          });
          itemsStore.unshift(created);
          project = { ...project, item_count: itemsStore.length };
          return HttpResponse.json(created, { status: 201 });
        },
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    expect(
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent),
    ).toEqual(["Older Recording"]);

    // Upload a new Item via the Upload modal
    await user.click(screen.getByRole("button", { name: /^upload$/i }));
    const dialog = await screen.findByRole("dialog");
    const fileInput = within(dialog).getByLabelText(
      /select audio source file/i,
    ) as HTMLInputElement;
    await user.upload(
      fileInput,
      new File(["audio"], "Newest Upload.wav", { type: "audio/wav" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: /^transcribe$/i }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Newly uploaded Item appears at the top immediately
    await waitFor(() => {
      const updatedTable = screen.getByRole("table", { name: /items/i });
      const names = within(updatedTable)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent);
      expect(names).toEqual(["Newest Upload", "Older Recording"]);
    });

    // Navigating back to / shows updated item_count
    await user.click(screen.getByRole("link", { name: /back to projects/i }));
    expect(await screen.findByText("2 Items")).toBeInTheDocument();
  });

  it("polls while any displayed Item is Queued or Transcribing and stops polling once all Items reach terminal states", async () => {
    const projectId = "00000000-0000-0000-0000-000000000020";
    const project = makeProject({
      id: projectId,
      name: "Live Polling",
      folder_count: 0,
      item_count: 2,
    });

    const snapshots: Item[][] = [
      [
        makeItem({
          id: "20000000-0000-0000-0000-000000000021",
          project_id: projectId,
          name: "First Clip",
          status: "queued",
          progress: 0,
        }),
        makeItem({
          id: "20000000-0000-0000-0000-000000000022",
          project_id: projectId,
          name: "Second Clip",
          status: "queued",
          progress: 0,
        }),
      ],
      [
        makeItem({
          id: "20000000-0000-0000-0000-000000000021",
          project_id: projectId,
          name: "First Clip",
          status: "transcribing",
          progress: 45,
        }),
        makeItem({
          id: "20000000-0000-0000-0000-000000000022",
          project_id: projectId,
          name: "Second Clip",
          status: "queued",
          progress: 0,
        }),
      ],
      [
        makeItem({
          id: "20000000-0000-0000-0000-000000000021",
          project_id: projectId,
          name: "First Clip",
          status: "completed",
          progress: 100,
        }),
        makeItem({
          id: "20000000-0000-0000-0000-000000000022",
          project_id: projectId,
          name: "Second Clip",
          status: "failed",
          progress: 0,
          error_message: "Audio decode failed",
        }),
      ],
    ];

    let pollCount = 0;
    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () => {
        const index = Math.min(pollCount, snapshots.length - 1);
        pollCount += 1;
        return HttpResponse.json(snapshots[index]);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    expect(within(table).getAllByText("Queued")).toHaveLength(2);

    await waitFor(
      () => {
        expect(within(table).getByText("Transcribing 45%")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    await waitFor(
      () => {
        expect(within(table).getByText("Completed")).toBeInTheDocument();
        expect(within(table).getByText("Failed")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    const countAtTerminal = pollCount;
    expect(countAtTerminal).toBe(3);

    // Confirm polling stops once all displayed Items are Completed or Failed
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(pollCount).toBe(countAtTerminal);
  }, 10000);

  it("does not poll when all initially displayed Items are already Completed or Failed", async () => {
    const projectId = "00000000-0000-0000-0000-000000000030";
    const project = makeProject({
      id: projectId,
      name: "Finished Project",
      folder_count: 0,
      item_count: 2,
    });

    let requestCount = 0;
    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () => {
        requestCount += 1;
        return HttpResponse.json([
          makeItem({
            id: "20000000-0000-0000-0000-000000000031",
            project_id: projectId,
            name: "Done Clip",
            status: "completed",
            progress: 100,
          }),
          makeItem({
            id: "20000000-0000-0000-0000-000000000032",
            project_id: projectId,
            name: "Broken Clip",
            status: "failed",
            progress: 0,
            error_message: "Inference error",
          }),
        ]);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    expect(within(table).getByText("Completed")).toBeInTheDocument();
    expect(within(table).getByText("Failed")).toBeInTheDocument();
    expect(requestCount).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(requestCount).toBe(1);
  }, 6000);

  it("renders live incremental Transcribing percentage progress bar and updates as polling progresses", async () => {
    const projectId = "00000000-0000-0000-0000-000000000040";
    const itemId = "20000000-0000-0000-0000-000000000041";
    const project = makeProject({
      id: projectId,
      name: "Live Progress",
      item_count: 1,
    });

    const snapshots: Item[][] = [
      [
        makeItem({
          id: itemId,
          project_id: projectId,
          name: "Interview",
          status: "transcribing",
          progress: 25,
        }),
      ],
      [
        makeItem({
          id: itemId,
          project_id: projectId,
          name: "Interview",
          status: "transcribing",
          progress: 75,
        }),
      ],
      [
        makeItem({
          id: itemId,
          project_id: projectId,
          name: "Interview",
          status: "completed",
          progress: 100,
        }),
      ],
    ];

    let pollCount = 0;
    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () => {
        const index = Math.min(pollCount, snapshots.length - 1);
        pollCount += 1;
        return HttpResponse.json(snapshots[index]);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    expect(within(table).getByText("Transcribing 25%")).toBeInTheDocument();
    const progressBar = within(table).getByRole("progressbar", {
      name: /transcription progress for interview/i,
    });
    expect(progressBar).toHaveAttribute("aria-valuenow", "25");

    await waitFor(
      () => {
        expect(within(table).getByText("Transcribing 75%")).toBeInTheDocument();
        expect(
          within(table).getByRole("progressbar", {
            name: /transcription progress for interview/i,
          }),
        ).toHaveAttribute("aria-valuenow", "75");
      },
      { timeout: 3000 },
    );

    await waitFor(
      () => {
        expect(within(table).getByText("Completed")).toBeInTheDocument();
        expect(
          within(table).queryByRole("progressbar"),
        ).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  }, 10000);

  it("shows Retry only on Failed Items, re-queues and resumes polling on Retry, and surfaces Retry errors", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000050";
    const failedId = "20000000-0000-0000-0000-000000000051";
    const completedId = "20000000-0000-0000-0000-000000000052";

    const project = makeProject({
      id: projectId,
      name: "Retry Project",
      item_count: 2,
    });

    let failedItem: Item = makeItem({
      id: failedId,
      project_id: projectId,
      name: "Flaky Clip",
      status: "failed",
      progress: 0,
      error_message: "CUDA out of memory",
      created_at: "2026-04-02T10:00:00Z",
    });
    const completedItem: Item = makeItem({
      id: completedId,
      project_id: projectId,
      name: "Done Clip",
      status: "completed",
      progress: 100,
      created_at: "2026-04-01T10:00:00Z",
    });

    let retryAttempts = 0;
    let pollsAfterRetry = 0;

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () => {
        if (retryAttempts >= 2) {
          pollsAfterRetry += 1;
          if (pollsAfterRetry === 2) {
            failedItem = {
              ...failedItem,
              status: "transcribing",
              progress: 60,
            };
          } else if (pollsAfterRetry >= 3) {
            failedItem = {
              ...failedItem,
              status: "completed",
              progress: 100,
            };
          }
        }
        return HttpResponse.json([failedItem, completedItem]);
      }),
      http.post(apiUrl(`/api/items/${failedId}/retry`), () => {
        retryAttempts += 1;
        if (retryAttempts === 1) {
          return HttpResponse.json(
            { detail: "Only Failed Items can be retried." },
            { status: 409 },
          );
        }
        failedItem = {
          ...failedItem,
          status: "queued",
          progress: 0,
          error_message: null,
        };
        return HttpResponse.json(failedItem);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    // Failed Item has Retry button; Completed Item does NOT
    const failedRow = rows[0];
    const completedRow = rows[1];
    expect(
      within(failedRow).getByRole("button", { name: /retry flaky clip/i }),
    ).toBeEnabled();
    expect(
      within(completedRow).queryByRole("button", { name: /retry/i }),
    ).not.toBeInTheDocument();

    // First Retry attempt returns 409 -> displays inline alert
    await user.click(
      within(failedRow).getByRole("button", { name: /retry flaky clip/i }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /only failed items can be retried/i,
    );

    // Second Retry attempt succeeds -> resets to Queued, resumes polling -> Transcribing 60% -> Completed
    await user.click(
      within(failedRow).getByRole("button", { name: /retry flaky clip/i }),
    );

    await waitFor(() => {
      expect(within(table).getByText("Queued")).toBeInTheDocument();
      expect(
        within(table).queryByRole("button", { name: /retry flaky clip/i }),
      ).not.toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(within(table).getByText("Transcribing 60%")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    await waitFor(
      () => {
        expect(within(table).getAllByText("Completed")).toHaveLength(2);
      },
      { timeout: 3000 },
    );
  }, 10000);
});
