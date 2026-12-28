import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import type { ReactNode } from "react";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: { retry: 0 },
  },
});

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <Toaster
        theme="dark"
        position="bottom-right"
        duration={2200}
        visibleToasts={3}
        toastOptions={{
          // Token classes only — no inline hex (blueprint §Fundações).
          classNames: {
            toast:
              "!border !border-edge !bg-surface2 !text-ink !rounded-lg !font-sans !text-sm",
            title: "!text-ink !font-semibold",
            description: "!text-muted",
            actionButton: "!bg-brand !text-black !font-semibold !rounded-md",
            cancelButton: "!bg-surface !text-muted !rounded-md",
          },
        }}
      />
    </QueryClientProvider>
  );
}
