import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render";

describe("App routing", () => {
  it("renders a not-found page for unknown routes and navigates back to Projects", async () => {
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/does-not-exist"] });

    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Back to Projects" }));

    expect(
      screen.getByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/no projects yet/i)).toBeInTheDocument();
  });
});
