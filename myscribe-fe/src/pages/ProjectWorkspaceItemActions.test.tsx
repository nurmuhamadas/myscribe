import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { apiUrl } from "@/lib/api";
import { itemQueryKey, type Item } from "@/lib/items";
import type { Project } from "@/lib/projects";
import { createQueryClient } from "@/lib/query-client";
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
    audio_original_extension: ".wav",
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    ...overrides,
  };
}

describe("ProjectWorkspacePage Item Download Audio and Rename actions", () => {
  it("exposes Download Audio and Rename actions for Items in every status and handles Rename success and inline 409 Conflict", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000100";

    const project = makeProject({
      id: projectId,
      name: "Research Archive",
      item_count: 4,
    });

    const itemsStore: Item[] = [
      makeItem({
        id: "20000000-0000-0000-0000-000000000101",
        project_id: projectId,
        name: "Queued Clip",
        status: "queued",
        created_at: "2026-04-04T10:00:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000102",
        project_id: projectId,
        name: "Active Interview",
        status: "transcribing",
        progress: 42,
        created_at: "2026-04-03T10:00:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000103",
        project_id: projectId,
        name: "Finished Keynote",
        status: "completed",
        progress: 100,
        created_at: "2026-04-02T10:00:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000104",
        project_id: projectId,
        name: "Broken Recording",
        status: "failed",
        error_message: "Inference error",
        created_at: "2026-04-01T10:00:00Z",
      }),
    ];

    const patchPayloads: Array<{ itemId: string; name: string }> = [];

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
        HttpResponse.json(itemsStore),
      ),
      http.patch(apiUrl("/api/items/:itemId"), async ({ params, request }) => {
        const itemId = String(params.itemId);
        const body = (await request.json()) as { name: string };
        patchPayloads.push({ itemId, name: body.name });

        const duplicate = itemsStore.find(
          (item) =>
            item.id !== itemId &&
            item.name.toLowerCase() === body.name.toLowerCase(),
        );
        if (duplicate) {
          return HttpResponse.json(
            {
              detail: "An Item with this name already exists in this location.",
            },
            { status: 409 },
          );
        }

        const targetIndex = itemsStore.findIndex((item) => item.id === itemId);
        if (targetIndex === -1) {
          return HttpResponse.json(
            { detail: "Item not found." },
            { status: 404 },
          );
        }

        const updated: Item = {
          ...itemsStore[targetIndex],
          name: body.name,
          updated_at: "2026-04-05T12:00:00Z",
        };
        itemsStore[targetIndex] = updated;
        return HttpResponse.json(updated);
      }),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const table = await screen.findByRole("table", { name: /items/i });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);

    // Every Item row exposes Download Audio and Rename regardless of status
    for (const row of rows) {
      expect(
        within(row).getByRole("button", { name: /download audio/i }),
      ).toBeEnabled();
      expect(
        within(row).getByRole("button", { name: /rename/i }),
      ).toBeEnabled();
    }

    // Open Rename dialog on the Queued Item
    const queuedRow = rows[0];
    await user.click(
      within(queuedRow).getByRole("button", { name: /rename/i }),
    );

    const dialog = await screen.findByRole("dialog", { name: /rename item/i });
    const nameInput = within(dialog).getByLabelText(/^name$/i);
    expect(nameInput).toHaveValue("Queued Clip");

    // Client-side validation rejects whitespace-only name
    await user.clear(nameInput);
    await user.type(nameInput, "   ");
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /item name is required/i,
    );
    expect(patchPayloads).toHaveLength(0);

    // Client-side validation rejects overly long name (> 255 chars)
    await user.clear(nameInput);
    await user.type(nameInput, "a".repeat(256));
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/255/i);
    expect(patchPayloads).toHaveLength(0);

    // Inline 409 Conflict error keeps dialog open
    await user.clear(nameInput);
    await user.type(nameInput, "finished keynote");
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /already exists/i,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Successful rename trims whitespace, updates cache/table, and closes dialog
    await user.clear(nameInput);
    await user.type(nameInput, "  Opening Remarks  ");
    await user.click(
      within(dialog).getByRole("button", { name: /save changes/i }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(patchPayloads.at(-1)).toEqual({
      itemId: "20000000-0000-0000-0000-000000000101",
      name: "Opening Remarks",
    });

    await waitFor(() => {
      expect(within(table).getByText("Opening Remarks")).toBeInTheDocument();
    });
    expect(within(table).queryByText("Queued Clip")).not.toBeInTheDocument();
  });

  it("streams Download Audio with filename matching current Item name and updates after Rename", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000200";
    const itemId = "20000000-0000-0000-0000-000000000201";

    const project = makeProject({
      id: projectId,
      name: "Downloads Project",
      item_count: 1,
    });
    let currentItem = makeItem({
      id: itemId,
      project_id: projectId,
      name: "Initial Recording",
      status: "queued",
      audio_original_extension: ".mp3",
    });

    const downloadedAnchors: Array<{ href: string; download: string }> = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-audio-url");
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
        http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
          HttpResponse.json([currentItem]),
        ),
        http.get(apiUrl(`/api/items/${itemId}/audio`), () => {
          const filename = `${currentItem.name}${currentItem.audio_original_extension}`;
          return new HttpResponse(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: {
              "Content-Type": "audio/mpeg",
              "Content-Disposition": `attachment; filename*=utf-8''${encodeURIComponent(filename)}`,
            },
          });
        }),
        http.patch(apiUrl(`/api/items/${itemId}`), async ({ request }) => {
          const body = (await request.json()) as { name: string };
          currentItem = { ...currentItem, name: body.name };
          return HttpResponse.json(currentItem);
        }),
      );

      renderApp({ initialEntries: [`/projects/${projectId}`] });

      const table = await screen.findByRole("table", { name: /items/i });
      const row = within(table).getAllByRole("row")[1];

      // Download before rename
      await user.click(
        within(row).getByRole("button", { name: /download audio/i }),
      );
      await waitFor(() => {
        expect(downloadedAnchors).toHaveLength(1);
      });
      expect(downloadedAnchors[0]).toEqual({
        href: "blob:mock-audio-url",
        download: "Initial Recording.mp3",
      });

      // Rename the Item
      await user.click(within(row).getByRole("button", { name: /rename/i }));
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
      await waitFor(() => {
        expect(within(table).getByText("Final Cut")).toBeInTheDocument();
      });

      // Download after rename -> uses updated filename immediately
      const updatedRow = within(table).getAllByRole("row")[1];
      await user.click(
        within(updatedRow).getByRole("button", { name: /download audio/i }),
      );
      await waitFor(() => {
        expect(downloadedAnchors).toHaveLength(2);
      });
      expect(downloadedAnchors[1]).toEqual({
        href: "blob:mock-audio-url",
        download: "Final Cut.mp3",
      });
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});

describe("ProjectWorkspacePage Item Delete action", () => {
  it("opens a confirmation dialog displaying the Item name, shows inline errors on failure, deletes on confirm, and updates caches", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000300";
    const activeItemId = "20000000-0000-0000-0000-000000000301";
    const completedItemId = "20000000-0000-0000-0000-000000000302";

    let itemsStore: Item[] = [
      makeItem({
        id: activeItemId,
        project_id: projectId,
        name: "Active Interview",
        status: "transcribing",
        progress: 35,
        created_at: "2026-04-04T10:00:00Z",
      }),
      makeItem({
        id: completedItemId,
        project_id: projectId,
        name: "Finished Keynote",
        status: "completed",
        progress: 100,
        created_at: "2026-04-03T10:00:00Z",
      }),
    ];

    const getProjectState = (): Project =>
      makeProject({
        id: projectId,
        name: "Interviews",
        item_count: itemsStore.length,
      });

    let shouldFailNextDelete = true;
    const deletedIds: string[] = [];

    server.use(
      http.get(apiUrl("/api/projects"), () =>
        HttpResponse.json([getProjectState()]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(getProjectState()),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
        HttpResponse.json(itemsStore),
      ),
      http.delete(apiUrl("/api/items/:itemId"), ({ params }) => {
        const itemId = String(params.itemId);
        if (shouldFailNextDelete) {
          shouldFailNextDelete = false;
          return HttpResponse.json(
            { detail: "Failed to remove Audio Source from disk." },
            { status: 500 },
          );
        }
        deletedIds.push(itemId);
        itemsStore = itemsStore.filter((item) => item.id !== itemId);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const queryClient = createQueryClient();
    queryClient.setQueryData(itemQueryKey(activeItemId), {
      id: activeItemId,
      name: "Active Interview",
    });

    renderApp({
      initialEntries: [`/projects/${projectId}`],
      queryClient,
    });

    const table = await screen.findByRole("table", { name: /items/i });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    // Every Item row exposes an enabled Delete action regardless of status
    for (const row of rows) {
      expect(
        within(row).getByRole("button", { name: /delete/i }),
      ).toBeEnabled();
    }

    // Open Delete confirmation dialog for Active Interview and cancel
    await user.click(
      within(rows[0]).getByRole("button", {
        name: /delete active interview/i,
      }),
    );
    const cancelDialog = await screen.findByRole("dialog", {
      name: /delete item/i,
    });
    expect(cancelDialog).toHaveTextContent("Active Interview");
    await user.click(
      within(cancelDialog).getByRole("button", { name: /cancel/i }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(deletedIds).toHaveLength(0);

    // Open Delete confirmation dialog again; first attempt fails -> inline error alert
    await user.click(
      within(rows[0]).getByRole("button", {
        name: /delete active interview/i,
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: /delete item/i });
    await user.click(
      within(dialog).getByRole("button", { name: /delete item/i }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /failed to remove audio source from disk/i,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Retry confirm -> succeeds, closes dialog, removes Item, purges item detail cache
    await user.click(
      within(dialog).getByRole("button", { name: /delete item/i }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(deletedIds).toEqual([activeItemId]);
    await waitFor(() => {
      expect(
        within(table).queryByText("Active Interview"),
      ).not.toBeInTheDocument();
    });
    expect(within(table).getByText("Finished Keynote")).toBeInTheDocument();
    expect(
      queryClient.getQueryData(itemQueryKey(activeItemId)),
    ).toBeUndefined();

    // Navigate back to ProjectsPage and confirm Project item_count decremented to 1 Item
    await user.click(screen.getByRole("link", { name: /back to projects/i }));
    const projectCard = (
      await screen.findByRole("link", { name: /interviews/i })
    ).closest("[data-slot='card']");
    expect(projectCard).not.toBeNull();
    expect(projectCard).toHaveTextContent("1 Item");
  });
});

describe("ProjectWorkspacePage Export Transcript modal and multi-file download", () => {
  it("disables Export Transcript for non-completed Items, validates modal inputs, surfaces errors, and downloads checked formats simultaneously", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000300";
    const completedId = "20000000-0000-0000-0000-000000000303";

    const project = makeProject({
      id: projectId,
      name: "Export Workspace",
      item_count: 4,
    });

    const itemsStore: Item[] = [
      makeItem({
        id: "20000000-0000-0000-0000-000000000301",
        project_id: projectId,
        name: "Queued Item",
        status: "queued",
        created_at: "2026-04-04T10:00:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000302",
        project_id: projectId,
        name: "Transcribing Item",
        status: "transcribing",
        progress: 55,
        created_at: "2026-04-03T10:00:00Z",
      }),
      makeItem({
        id: completedId,
        project_id: projectId,
        name: "Finished Keynote",
        status: "completed",
        progress: 100,
        created_at: "2026-04-02T10:00:00Z",
      }),
      makeItem({
        id: "20000000-0000-0000-0000-000000000304",
        project_id: projectId,
        name: "Failed Item",
        status: "failed",
        error_message: "Audio decode failed",
        created_at: "2026-04-01T10:00:00Z",
      }),
    ];

    const exportRequests: Array<{
      format: string | null;
      maxWords: string | null;
      maxDuration: string | null;
      maxChars: string | null;
      sentenceAware: string | null;
    }> = [];
    let failCsvOnce = true;

    const downloadedAnchors: Array<{ href: string; download: string }> = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-export-url");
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
        http.get(apiUrl(`/api/projects/${projectId}/items`), () =>
          HttpResponse.json(itemsStore),
        ),
        http.get(apiUrl(`/api/items/${completedId}/export`), ({ request }) => {
          const url = new URL(request.url);
          const format = url.searchParams.get("format");
          exportRequests.push({
            format,
            maxWords: url.searchParams.get("max_words"),
            maxDuration: url.searchParams.get("max_duration"),
            maxChars: url.searchParams.get("max_chars"),
            sentenceAware: url.searchParams.get("sentence_aware"),
          });

          if (format === "csv" && failCsvOnce) {
            failCsvOnce = false;
            return HttpResponse.json(
              { detail: "Export service temporarily unavailable." },
              { status: 500 },
            );
          }

          return new HttpResponse(`content-${format}`, {
            status: 200,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Content-Disposition": `attachment; filename="Finished Keynote.${format}"`,
            },
          });
        }),
      );

      renderApp({ initialEntries: [`/projects/${projectId}`] });

      const table = await screen.findByRole("table", { name: /items/i });

      expect(
        within(table).getByRole("button", {
          name: /export transcript for queued item/i,
        }),
      ).toBeDisabled();
      expect(
        within(table).getByRole("button", {
          name: /export transcript for transcribing item/i,
        }),
      ).toBeDisabled();
      expect(
        within(table).getByRole("button", {
          name: /export transcript for failed item/i,
        }),
      ).toBeDisabled();

      const completedExportButton = within(table).getByRole("button", {
        name: /export transcript for finished keynote/i,
      });
      expect(completedExportButton).toBeEnabled();

      await user.click(completedExportButton);

      const dialog = await screen.findByRole("dialog", {
        name: /export transcript/i,
      });

      const txtCheckbox = within(dialog).getByRole("checkbox", {
        name: /export as txt/i,
      });
      const csvCheckbox = within(dialog).getByRole("checkbox", {
        name: /export as csv/i,
      });
      const srtCheckbox = within(dialog).getByRole("checkbox", {
        name: /export as srt/i,
      });
      const sentenceAwareCheckbox = within(dialog).getByRole("checkbox", {
        name: /sentence-aware segmentation/i,
      });

      expect(txtCheckbox).not.toBeChecked();
      expect(csvCheckbox).not.toBeChecked();
      expect(srtCheckbox).not.toBeChecked();
      expect(sentenceAwareCheckbox).toBeChecked();

      const maxWordsInput = within(dialog).getByLabelText(
        /max words per segment/i,
      );
      const maxDurationInput = within(dialog).getByLabelText(
        /max duration per segment/i,
      );
      const maxCharsInput = within(dialog).getByLabelText(
        /max characters per segment/i,
      );

      expect(maxWordsInput).toHaveValue(8);
      expect(maxDurationInput).toHaveValue(10);
      expect(maxCharsInput).toHaveValue(80);

      const downloadButton = within(dialog).getByRole("button", {
        name: /^download$/i,
      });
      expect(downloadButton).toBeDisabled();

      // Check TXT and CSV, then test numeric validation
      await user.click(txtCheckbox);
      await user.click(csvCheckbox);
      expect(downloadButton).toBeEnabled();

      await user.clear(maxWordsInput);
      expect(downloadButton).toBeDisabled();
      await user.type(maxWordsInput, "0");
      expect(downloadButton).toBeDisabled();
      await user.clear(maxWordsInput);
      await user.type(maxWordsInput, "6");
      expect(downloadButton).toBeEnabled();

      await user.clear(maxDurationInput);
      await user.type(maxDurationInput, "-1");
      expect(downloadButton).toBeDisabled();
      await user.clear(maxDurationInput);
      await user.type(maxDurationInput, "4.5");
      expect(downloadButton).toBeEnabled();

      await user.clear(maxCharsInput);
      await user.type(maxCharsInput, "1.5");
      expect(downloadButton).toBeDisabled();
      await user.clear(maxCharsInput);
      await user.type(maxCharsInput, "60");
      expect(downloadButton).toBeEnabled();

      await user.click(sentenceAwareCheckbox);
      expect(sentenceAwareCheckbox).not.toBeChecked();

      // First click fails on CSV -> inline alert shown, modal remains open
      await user.click(downloadButton);
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        /export service temporarily unavailable/i,
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      // Retry click succeeds and downloads both checked formats simultaneously, then closes modal
      downloadedAnchors.length = 0;
      exportRequests.length = 0;
      await user.click(downloadButton);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      expect(exportRequests).toHaveLength(2);
      expect(exportRequests).toEqual(
        expect.arrayContaining([
          {
            format: "txt",
            maxWords: "6",
            maxDuration: "4.5",
            maxChars: "60",
            sentenceAware: "false",
          },
          {
            format: "csv",
            maxWords: "6",
            maxDuration: "4.5",
            maxChars: "60",
            sentenceAware: "false",
          },
        ]),
      );
      expect(downloadedAnchors.map((a) => a.download).sort()).toEqual([
        "Finished Keynote.csv",
        "Finished Keynote.txt",
      ]);
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});
