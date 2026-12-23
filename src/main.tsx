import { limits, monitorReviews } from "@/lib/review-activity";
import { ErrorBoundary } from "@/app/error-boundary";
import { router } from "@/app/router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { clearHighlightCache } from "@/lib/lang";
import React from "react";
import ReactDOM from "react-dom/client";
import { limitReviewMemory } from "@/lib/review-memory";
import { retryDelay, shouldRetry } from "@/lib/reliability";
import "@/styles/globals.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      networkMode: "offlineFirst",
      staleTime: 15_000,
      gcTime: 30 * 60_000,
      retry: shouldRetry,
      retryDelay,
    },
  },
});

const memory = limitReviewMemory(queryClient);
monitorReviews((mode) => {
  memory.trim(limits[mode].units, limits[mode].age);
  if (mode === "sleep") clearHighlightCache();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
