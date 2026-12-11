import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import type { Folder, FolderDetail } from "@/lib/folders";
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

function readFormDataFilename(entry: FormDataEntryValue | null): string | null {
  if (entry && typeof entry === "object" && "name" in entry) {
    return entry.name;
  }
  return null;
}

describe("ProjectWorkspacePage Upload Audio Source", () => {
  it("opens the Upload modal from Project root, defaults to Indonesian, disables Transcribe until a file is staged, and uploads via multipart FormData", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const project = makeProject({ id: projectId, name: "Interviews" });

    let capturedFilename: string | null = null;
    let capturedLanguage: FormDataEntryValue | null = null;
    let capturedFolderId: FormDataEntryValue | null = null;

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
      http.post(
        apiUrl(`/api/projects/${projectId}/items`),
        async ({ request }) => {
          const formData = await request.formData();
          const uploaded = formData.get("file");
          capturedFilename = readFormDataFilename(uploaded);
          capturedLanguage = formData.get("language");
          capturedFolderId = formData.get("folder_id");
          return HttpResponse.json(
            {
              id: "20000000-0000-0000-0000-000000000001",
              project_id: projectId,
              folder_id: null,
              name: "meeting",
              language: "id",
              duration_seconds: 12.5,
              status: "queued",
              progress: 0,
              error_message: null,
              audio_original_extension: ".mp3",
              created_at: "2026-04-01T10:05:00Z",
              updated_at: "2026-04-01T10:05:00Z",
            },
            { status: 201 },
          );
        },
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    const uploadButton = await screen.findByRole("button", {
      name: /^upload$/i,
    });
    expect(
      screen.getByRole("button", { name: /new folder/i }),
    ).toBeInTheDocument();

    await user.click(uploadButton);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("radio", { name: /indonesian/i }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole("radio", { name: /english/i }),
    ).not.toBeChecked();

    const transcribeButton = within(dialog).getByRole("button", {
      name: /^transcribe$/i,
    });
    expect(transcribeButton).toBeDisabled();

    const fileInput = within(dialog).getByLabelText(
      /select audio source file/i,
    ) as HTMLInputElement;
    const audioFile = new File(["fake-mp3-bytes"], "meeting.mp3", {
      type: "audio/mpeg",
    });
    await user.upload(fileInput, audioFile);

    expect(within(dialog).getByText("meeting.mp3")).toBeInTheDocument();
    expect(transcribeButton).toBeEnabled();

    await user.click(transcribeButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(capturedFilename).toBe("meeting.mp3");
    expect(capturedLanguage).toBe("id");
    expect(capturedFolderId).toBeNull();
  });

  it("uploads inside a Folder with English selected, supports drag-and-drop replacement and clearing, and shows inline validation errors without closing", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000002";
    const folderId = "10000000-0000-0000-0000-000000000010";
    const project = makeProject({
      id: projectId,
      name: "Podcasts",
      folder_count: 1,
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

    let attempt = 0;
    let lastUploadedFilename: string | null = null;
    let lastLanguage: FormDataEntryValue | null = null;
    let lastFolderId: FormDataEntryValue | null = null;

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
      http.post(
        apiUrl(`/api/projects/${projectId}/items`),
        async ({ request }) => {
          attempt += 1;
          const formData = await request.formData();
          const uploaded = formData.get("file");
          lastUploadedFilename = readFormDataFilename(uploaded);
          lastLanguage = formData.get("language");
          lastFolderId = formData.get("folder_id");

          if (attempt === 1) {
            return HttpResponse.json(
              { detail: "Uploaded file does not contain an audio stream." },
              { status: 400 },
            );
          }

          return HttpResponse.json(
            {
              id: "20000000-0000-0000-0000-000000000002",
              project_id: projectId,
              folder_id: folderId,
              name: "episode-1",
              language: "en",
              duration_seconds: 42.0,
              status: "queued",
              progress: 0,
              error_message: null,
              audio_original_extension: ".mp4",
              created_at: "2026-04-01T10:10:00Z",
              updated_at: "2026-04-01T10:10:00Z",
            },
            { status: 201 },
          );
        },
      ),
    );

    renderApp({
      initialEntries: [`/projects/${projectId}/folders/${folderId}`],
    });

    const uploadButton = await screen.findByRole("button", {
      name: /^upload$/i,
    });
    await user.click(uploadButton);

    const dialog = await screen.findByRole("dialog");
    const dropzone = within(dialog).getByTestId("upload-dropzone");
    const transcribeButton = within(dialog).getByRole("button", {
      name: /^transcribe$/i,
    });

    // Drag-and-drop first file
    const firstFile = new File(["video-only"], "silent.mp4", {
      type: "video/mp4",
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [firstFile] },
    });
    expect(within(dialog).getByText("silent.mp4")).toBeInTheDocument();
    expect(transcribeButton).toBeEnabled();

    // Clear staged file disables Transcribe again
    await user.click(
      within(dialog).getByRole("button", { name: /clear selected file/i }),
    );
    expect(within(dialog).queryByText("silent.mp4")).not.toBeInTheDocument();
    expect(transcribeButton).toBeDisabled();

    // Stage via drop, then replace with another dropped file
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [firstFile] },
    });
    expect(within(dialog).getByText("silent.mp4")).toBeInTheDocument();

    // Switch language to English and submit silent file -> inline error, dialog stays open
    await user.click(within(dialog).getByRole("radio", { name: /english/i }));
    expect(
      within(dialog).getByRole("radio", { name: /english/i }),
    ).toBeChecked();

    await user.click(transcribeButton);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Uploaded file does not contain an audio stream.",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Replace staged file with a valid file via drop -> clears error and succeeds
    const validFile = new File(["valid-mp4-audio"], "episode-1.mp4", {
      type: "video/mp4",
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [validFile] },
    });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dialog).getByText("episode-1.mp4")).toBeInTheDocument();
    expect(within(dialog).queryByText("silent.mp4")).not.toBeInTheDocument();

    await user.click(transcribeButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(lastUploadedFilename).toBe("episode-1.mp4");
    expect(lastLanguage).toBe("en");
    expect(lastFolderId).toBe(folderId);
  });

  it("replaces a staged file via file picker and resets staged state when cancelled and reopened", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-0000-0000-000000000003";
    const project = makeProject({ id: projectId, name: "Lectures" });

    server.use(
      http.get(apiUrl(`/api/projects/${projectId}`), () =>
        HttpResponse.json(project),
      ),
      http.get(apiUrl(`/api/projects/${projectId}/folders`), () =>
        HttpResponse.json([]),
      ),
    );

    renderApp({ initialEntries: [`/projects/${projectId}`] });

    await user.click(await screen.findByRole("button", { name: /^upload$/i }));
    const dialog = await screen.findByRole("dialog");

    const fileInput = within(dialog).getByLabelText(
      /select audio source file/i,
    ) as HTMLInputElement;
    await user.upload(
      fileInput,
      new File(["first"], "lecture-draft.wav", { type: "audio/wav" }),
    );
    expect(within(dialog).getByText("lecture-draft.wav")).toBeInTheDocument();

    // Selecting another file replaces the currently staged file
    await user.upload(
      fileInput,
      new File(["second"], "lecture-final.m4a", { type: "audio/mp4" }),
    );
    expect(within(dialog).getByText("lecture-final.m4a")).toBeInTheDocument();
    expect(
      within(dialog).queryByText("lecture-draft.wav"),
    ).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: /english/i }));
    await user.click(within(dialog).getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Reopening resets staged file and restores Indonesian as default language
    await user.click(screen.getByRole("button", { name: /^upload$/i }));
    const reopened = await screen.findByRole("dialog");
    expect(
      within(reopened).queryByText("lecture-final.m4a"),
    ).not.toBeInTheDocument();
    expect(
      within(reopened).getByRole("radio", { name: /indonesian/i }),
    ).toBeChecked();
    expect(
      within(reopened).getByRole("button", { name: /^transcribe$/i }),
    ).toBeDisabled();
  });
});
