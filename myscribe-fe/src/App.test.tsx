import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/lib/api";
import { renderApp } from "@/test/render";
import { server } from "@/test/server";

describe("App smoke integration", () => {
  it("renders the home shell and displays API health status from the HTTP boundary", async () => {
    renderApp();

    expect(
      screen.getByRole("heading", { name: "MyScribe" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("API status: ok")).toBeInTheDocument();
  });

  it("displays an unavailable status when the backend health request fails", async () => {
    server.use(
      http.get(apiUrl("/health"), () => {
        return HttpResponse.json({ status: "unavailable" }, { status: 503 });
      }),
    );

    renderApp();

    expect(
      await screen.findByText("API status: unavailable"),
    ).toBeInTheDocument();
  });

  it("renders a not-found page for unknown routes and navigates back to home", async () => {
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/does-not-exist"] });

    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Back to Projects" }));

    expect(
      screen.getByRole("heading", { name: "MyScribe" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("API status: ok")).toBeInTheDocument();
  });
});
