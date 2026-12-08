import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import AdminPropertiesPage from "@/features/admin/pages/AdminPropertiesPage";
import type { AdminProperty } from "@/features/admin/api/adminProperties.service";

const { invoke, toast } = vi.hoisted(() => ({ invoke: vi.fn(), toast: vi.fn() }));

vi.mock("@/lib/supabase/browserClient", () => ({
  getBrowserSupabaseClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: { access_token: "token", user: { email: "admin@example.fr" } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    functions: { invoke },
  }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/seo/useSeo", () => ({ useSeo: vi.fn() }));

const property: AdminProperty = {
  id: 5123,
  title: "Appartement témoin",
  slug: "appartement-temoin",
  transaction_type: "vente",
  property_type: "appartement",
  status: "active",
  admin_status_override: null,
  is_featured: false,
  is_online: true,
  agent_id: null,
  price_amount: 250_000,
  price_currency: "EUR",
  surface_m2: 80,
  bedrooms: 2,
  postal_code: null,
  published_at: null,
  updated_at: "2026-01-01T00:00:00Z",
  city: null,
  images: null,
};

it("keeps the edited price after a failed save and updates the listing on retry", async () => {
  const patch = vi.fn()
    .mockResolvedValueOnce({ error: new Error("Temporary failure") })
    .mockResolvedValueOnce({ data: { property: { ...property, price_amount: 235_000 } }, error: null });
  invoke.mockImplementation((name: string, options: { method: string; body?: unknown }) => {
    if (options.method === "PATCH") return patch(options.body);
    if (name.endsWith("view=agents")) return { data: { agents: [] } };
    if (name.endsWith("view=likes-summary")) return { data: { likes: [] } };
    return { data: { properties: [property] } };
  });

  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><AdminPropertiesPage /></MemoryRouter>
    </QueryClientProvider>,
  );

  const [editPrice] = await screen.findAllByRole("button", { name: /Modifier le prix de Appartement témoin/ });
  fireEvent.click(editPrice);
  const dialog = within(await screen.findByRole("dialog", { name: "Modifier le prix" }));
  const input = dialog.getByLabelText("Prix de vente (€)");
  expect(input).toHaveValue("250000");

  fireEvent.change(input, { target: { value: "-10" } });
  fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(patch).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "235 000" } });
  fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Impossible d’enregistrer le prix");
  expect(input).toHaveValue("235 000");
  expect(editPrice).toHaveTextContent(/250\s000/);

  fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(patch).toHaveBeenCalledTimes(2);
  expect(patch).toHaveBeenLastCalledWith({ id: 5123, priceAmount: 235_000 });
  expect(editPrice).toHaveTextContent(/235\s000/);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Prix mis à jour" }));
});
