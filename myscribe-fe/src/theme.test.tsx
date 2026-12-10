import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import indexHtml from "../index.html?raw";
import { installMatchMedia } from "@/test/matchMedia";
import { renderApp } from "@/test/render";

describe("App layout and theme", () => {
  it("renders a shared top bar with MyScribe brand link, logo, and theme toggle across routes", async () => {
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/does-not-exist"] });

    const banner = screen.getByRole("banner", { name: "App header" });
    const brandLink = within(banner).getByRole("link", { name: /myscribe/i });
    expect(brandLink).toHaveAttribute("href", "/");
    const logo = within(brandLink).getByRole("presentation", { hidden: true });
    expect(logo).toHaveAttribute(
      "src",
      expect.stringContaining("myscribe-logo"),
    );
    expect(
      within(banner).getByRole("button", { name: /toggle theme/i }),
    ).toBeInTheDocument();

    await user.click(brandLink);

    expect(
      screen.getByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("banner", { name: "App header" })).getByRole(
        "button",
        { name: /toggle theme/i },
      ),
    ).toBeInTheDocument();
  });

  it("defaults to system theme and tracks live OS prefers-color-scheme changes", () => {
    const media = installMatchMedia(true);

    renderApp();

    expect(document.documentElement).toHaveClass("dark");

    act(() => {
      media.setMatches(false);
    });
    expect(document.documentElement).not.toHaveClass("dark");

    act(() => {
      media.setMatches(true);
    });
    expect(document.documentElement).toHaveClass("dark");
  });

  it("switches between Dark, Light, and System via the dropdown and persists to localStorage", async () => {
    const user = userEvent.setup();
    const media = installMatchMedia(false);

    renderApp();

    const trigger = screen.getByRole("button", { name: /toggle theme/i });

    await user.click(trigger);
    expect(
      screen.getByRole("menuitemradio", { name: "System" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));

    expect(document.documentElement).toHaveClass("dark");
    expect(window.localStorage.getItem("myscribe-theme")).toBe("dark");

    await user.click(trigger);
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("menuitemradio", { name: "Light" }));

    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem("myscribe-theme")).toBe("light");

    // OS switches to dark, but explicit Light stays light
    act(() => {
      media.setMatches(true);
    });
    expect(document.documentElement).not.toHaveClass("dark");

    // Switching back to System picks up the dark OS preference immediately
    await user.click(trigger);
    await user.click(screen.getByRole("menuitemradio", { name: "System" }));

    expect(document.documentElement).toHaveClass("dark");
    expect(window.localStorage.getItem("myscribe-theme")).toBe("system");
  });

  it("restores saved theme from localStorage and syncs changes across tabs via storage events", () => {
    installMatchMedia(false);
    window.localStorage.setItem("myscribe-theme", "dark");

    renderApp();
    expect(document.documentElement).toHaveClass("dark");

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "unrelated-key",
          newValue: "light",
        }),
      );
    });
    expect(document.documentElement).toHaveClass("dark");

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "myscribe-theme",
          newValue: "light",
        }),
      );
    });
    expect(document.documentElement).not.toHaveClass("dark");

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "myscribe-theme",
          newValue: "dark",
        }),
      );
    });
    expect(document.documentElement).toHaveClass("dark");

    // Clearing the key in another tab falls back to system (light)
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "myscribe-theme",
          newValue: null,
        }),
      );
    });
    expect(document.documentElement).not.toHaveClass("dark");

    // Calling localStorage.clear() in another tab (key === null) also falls back to system
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "myscribe-theme",
          newValue: "dark",
        }),
      );
    });
    expect(document.documentElement).toHaveClass("dark");

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("falls back to system when localStorage has an invalid value or throws, and still switches in memory", async () => {
    const user = userEvent.setup();
    installMatchMedia(true);
    window.localStorage.setItem("myscribe-theme", "sepia");

    const { unmount } = renderApp();
    expect(document.documentElement).toHaveClass("dark");
    unmount();

    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("Storage disabled");
      });
    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Storage disabled");
      });

    try {
      installMatchMedia(false);
      renderApp();
      expect(document.documentElement).not.toHaveClass("dark");

      await user.click(screen.getByRole("button", { name: /toggle theme/i }));
      await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));

      expect(document.documentElement).toHaveClass("dark");
    } finally {
      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
    }
  });
});

function runPrePaintBootScript() {
  const parser = new DOMParser();
  const doc = parser.parseFromString(indexHtml, "text/html");
  const inlineScript = Array.from(doc.querySelectorAll("script")).find(
    (script) => !script.hasAttribute("src"),
  );
  expect(inlineScript?.textContent).toBeTruthy();
  const fn = new Function(inlineScript!.textContent!);
  fn();
}

describe("Pre-paint inline boot script (index.html)", () => {
  it("applies .dark synchronously based on stored preference, system preference, and storage fallback", () => {
    // Stored dark overrides light OS
    installMatchMedia(false);
    window.localStorage.setItem("myscribe-theme", "dark");
    runPrePaintBootScript();
    expect(document.documentElement).toHaveClass("dark");

    // Stored light overrides dark OS
    installMatchMedia(true);
    window.localStorage.setItem("myscribe-theme", "light");
    runPrePaintBootScript();
    expect(document.documentElement).not.toHaveClass("dark");

    // Stored system follows dark OS
    installMatchMedia(true);
    window.localStorage.setItem("myscribe-theme", "system");
    runPrePaintBootScript();
    expect(document.documentElement).toHaveClass("dark");

    // Invalid stored value falls back to system (light OS)
    installMatchMedia(false);
    window.localStorage.setItem("myscribe-theme", "invalid");
    runPrePaintBootScript();
    expect(document.documentElement).not.toHaveClass("dark");

    // Throwing localStorage falls back to system (dark OS) without throwing
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("Storage disabled");
      });
    try {
      installMatchMedia(true);
      runPrePaintBootScript();
      expect(document.documentElement).toHaveClass("dark");
    } finally {
      getItemSpy.mockRestore();
    }
  });
});
