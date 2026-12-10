import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import { apiUrl } from "@/lib/api";

export const handlers = [
  http.get(apiUrl("/health"), () => {
    return HttpResponse.json({ status: "ok" });
  }),
];

export const server = setupServer(...handlers);
