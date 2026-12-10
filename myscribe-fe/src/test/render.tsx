import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { render, type RenderOptions } from "@testing-library/react";
import { MemoryRouter, type MemoryRouterProps } from "react-router";

import { App } from "@/App";
import { ThemeProvider } from "@/components/ThemeProvider";
import { createQueryClient } from "@/lib/query-client";

export interface RenderAppOptions extends Omit<RenderOptions, "wrapper"> {
  initialEntries?: MemoryRouterProps["initialEntries"];
  queryClient?: QueryClient;
}

export function renderApp(options: RenderAppOptions = {}) {
  const {
    initialEntries = ["/"],
    queryClient = createQueryClient(),
    ...renderOptions
  } = options;

  const result = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={initialEntries}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
    renderOptions,
  );

  return {
    ...result,
    queryClient,
  };
}
