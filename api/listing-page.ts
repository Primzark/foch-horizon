import { readFile } from "node:fs/promises";
import { join } from "node:path";

type Listing = {
  id: number;
  slug: string;
  title: string;
  status: string;
  is_online?: boolean;
  transaction_type: string;
  property_type: string;
  description?: string | null;
  price_amount: number;
  price_currency: string;
  surface_m2?: number | null;
  postal_code?: string | null;
  city?: { name?: string; slug?: string } | null;
  images?: Array<{ source_url?: string; sort_order?: number }> | null;
};

const publicCache = "public, max-age=0, s-maxage=60";
const priceFormat = new Intl.NumberFormat("fr-FR");
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const jsonScript = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

function listingPath({ id, slug }: Pick<Listing, "id" | "slug">): string {
  const cleanSlug = slug.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const suffix = `-${id}`;
  const canonicalSlug = cleanSlug.endsWith(suffix) ? cleanSlug.slice(0, -suffix.length) : cleanSlug;
  return `/biens/${id}-${canonicalSlug || "annonce"}`;
}

function propertyApi(path: string): Promise<Response> {
  const projectUrl = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_PROJECT_URL?.trim()
    || "https://rcrulfdobtmfxzpuyryn.supabase.co";
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim() || process.env.VITE_SUPABASE_ANON_KEY?.trim();
  return fetch(new URL(`/functions/v1/${path}`, projectUrl), {
    headers: anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : undefined,
    signal: AbortSignal.timeout(4_000),
  });
}

function htmlResponse(request: Request, body: string, status = 200, cacheControl = publicCache): Response {
  return new Response(request.method === "HEAD" ? null : body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cacheControl },
  });
}

function imageUrls(listing: Listing): string[] {
  return [...(listing.images ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .flatMap(({ source_url }) => {
      try {
        const url = new URL(source_url ?? "");
        return ["https:", "http:"].includes(url.protocol) ? [url.href] : [];
      } catch {
        return [];
      }
    });
}

function renderListing(shell: string, listing: Listing, siteUrl: string): string {
  const { id, title, status, property_type: type, price_amount: amount, price_currency: currency } = listing;
  const city = listing.city?.name || "";
  const price = `${priceFormat.format(amount)} ${!currency || currency === "EUR" ? "€" : currency}`;
  const images = imageUrls(listing);
  const image = images[0] ?? `${siteUrl}/images/agence-foch.jpg`;
  const canonical = `${siteUrl}${listingPath(listing)}`;
  const description = (listing.description ?? "").replace(/\\r\\n|\\n|\\r|\r\n?/g, "\n").trim();
  const propertyType = type === "appartement" ? "Appartement" : type === "maison_villa" ? "Maison" : "Bien immobilier";
  const seoTitle = [title, city, `Réf. ${id}`, "Foch Immobilier"].filter(Boolean).join(" | ");
  const priceStatus = status === "sold" ? "Vendu par l’agence" : price;
  const details = [propertyType, city, listing.surface_m2 ? `${listing.surface_m2} m²` : "", priceStatus, `Réf. ${id}`].filter(Boolean).join(" · ");
  const summary = description.replace(/\s+/g, " ").slice(0, 155) || details;
  const listingData = {
    "@context": "https://schema.org",
    "@type": "RealEstateListing",
    url: canonical,
    name: title,
    identifier: String(id),
    description,
    image: images,
    mainEntity: {
      "@type": type === "appartement" ? "Apartment" : type === "maison_villa" ? "House" : "Accommodation",
      address: { "@type": "PostalAddress", addressLocality: city, postalCode: listing.postal_code, addressCountry: "FR" },
    },
  };
  const head = [
    `<title>${escapeHtml(seoTitle)}</title>`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta name="description" content="${escapeHtml(summary)}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    ...[["title", seoTitle], ["description", summary], ["image", image]].flatMap(([name, value]) => [
      `<meta property="og:${name}" content="${escapeHtml(value)}">`,
      `<meta name="twitter:${name}" content="${escapeHtml(value)}">`,
    ]),
    `<script type="application/ld+json" data-foch-jsonld="true">${jsonScript(listingData)}</script>`,
    `<script id="foch-property-snapshot" type="application/json">${jsonScript(listing)}</script>`,
  ].join("\n");
  const body = `<main class="container mx-auto px-4 py-8">
    <p><a class="underline" href="/biens">Biens immobiliers</a>${listing.city?.slug === "le-havre" ? ' · <a class="underline" href="/immobilier/le-havre">Immobilier au Havre</a>' : ""}</p>
    <h1 class="mt-4 font-display text-3xl">${escapeHtml(title)}</h1>
    <p class="mt-2">${escapeHtml(details)}</p>
    ${images.length ? `<img class="mt-5 max-h-[28rem] rounded-xl object-contain" src="${escapeHtml(image)}" alt="${escapeHtml(title)}">` : ""}
    ${description ? `<p class="mt-5 max-w-3xl whitespace-pre-line">${escapeHtml(description)}</p>` : ""}
    <p class="mt-5"><a class="underline" href="/contact">Contacter Foch Immobilier</a></p>
  </main>`;

  return shell.replace(/<title>[\s\S]*?<\/title>|<meta\s[^>]*(?:name="(?:description|twitter:(?:title|description|image))"|property="og:(?:title|description|image)")[^>]*>/g, "")
    .replace("</head>", () => `${head}\n</head>`)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

async function leHavrePage(request: Request): Promise<Response> {
  const html = await readFile(join(process.cwd(), "dist/seo/le-havre.html"), "utf8");
  let content = '<p>Les annonces sont temporairement indisponibles. <a class="underline" href="/biens?city=le-havre">Voir les biens au Havre</a></p>';
  let cacheControl = "no-store";
  try {
    const response = await propertyApi("city-properties/le-havre");
    if (!response.ok) throw new Error(`City inventory returned ${response.status}`);
    const { items }: { items: Listing[] } = await response.json();
    const links = items.map((item) => {
      const surface = item.surface_m2 && Number.isFinite(item.surface_m2) ? ` · ${item.surface_m2} m²` : "";
      return `<li><a class="text-brand-strong underline underline-offset-4" href="${listingPath(item)}">${escapeHtml(item.title)}</a>${surface}</li>`;
    });
    content = links.length ? `<ul class="grid gap-3 md:grid-cols-2">${links.join("\n")}</ul>` : "<p>Aucune annonce active au Havre pour le moment.</p>";
    cacheControl = publicCache;
  } catch (error) {
    console.error("Le Havre listing HTML:", error);
  }
  return htmlResponse(request, html.replace(/<!--foch-le-havre-listings-->[\s\S]*?<!--\/foch-le-havre-listings-->/, () => content), 200, cacheControl);
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "");
    const notFound = async () => htmlResponse(request, await readFile(join(process.cwd(), "dist/404.html"), "utf8"), 404, "no-store");
    const rewritten = pathname === "/api/listing-page";
    const legacy = pathname.startsWith("/annonce/") || (rewritten && !url.searchParams.has("listingRoute") && url.searchParams.has("listingRef"));
    const segment = pathname.match(/^\/(?:annonce|biens)\/([^/]+)/)?.[1]
      ?? url.searchParams.get("listingRoute") ?? url.searchParams.get("listingRef") ?? "";
    const id = Number(segment.match(/^(\d+)(?:-[a-zA-Z0-9-]+)?$/)?.[1]);

    try {
      if (pathname === "/immobilier/le-havre" || (rewritten && !segment && url.searchParams.get("page") === "le-havre")) {
        return await leHavrePage(request);
      }
      if (!Number.isSafeInteger(id) || id <= 0) return await notFound();

      const response = await propertyApi(`property-detail/${id}`);
      if (response.status === 404 || response.status === 410) return await notFound();
      if (!response.ok) throw new Error(`Listing lookup returned ${response.status}`);
      const listing: Listing = await response.json();
      if (listing.id !== id || typeof listing.slug !== "string") throw new Error("Invalid listing response");
      if (listing.is_online === false || listing.status === "off_market" || listing.transaction_type !== "vente") return await notFound();

      const canonicalPath = listingPath(listing);
      if (legacy || `/biens/${segment}` !== canonicalPath || (pathname.startsWith("/biens/") && pathname !== canonicalPath)) {
        const query = new URLSearchParams(url.search);
        query.delete("listingRef");
        query.delete("listingRoute");
        query.delete("fochRest");
        const suffix = query.size ? `?${query}` : "";
        return new Response(null, { status: 308, headers: { Location: `${canonicalPath}${suffix}`, "Cache-Control": publicCache } });
      }

      const siteUrl = (process.env.VITE_PUBLIC_SITE_URL?.trim() || "https://www.fochimmobilier.com").replace(/\/+$/, "");
      const shell = await readFile(join(process.cwd(), "dist/spa.html"), "utf8");
      return htmlResponse(request, renderListing(shell, listing, siteUrl));
    } catch (error) {
      console.error("Public listing HTML:", error);
      const shell = await readFile(join(process.cwd(), "dist/spa.html"), "utf8").catch(() => "Annonce temporairement indisponible.");
      return htmlResponse(request, shell, 503, "no-store");
    }
  },
};
