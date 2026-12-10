import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { apiUrl } from "@/lib/api";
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
