import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import { apiUrl } from "@/lib/api";

export const handlers = [
  http.get(apiUrl("/health"), () => {
    return HttpResponse.json({ status: "ok" });
  }),
  http.get(apiUrl("/api/projects"), () => {
    return HttpResponse.json([]);
  }),
  http.get(apiUrl("/api/projects/:projectId/items"), () => {
    return HttpResponse.json([]);
  }),
];

export const server = setupServer(...handlers);
