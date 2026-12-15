import { MetadataRoute } from "next";

// Rastreadores de SEO comercial não trazem leitores e cada visita a uma ficha
// de CVE ou matéria ainda não cacheada consome CPU da hospedagem.
const SEO_CRAWLERS = ["SemrushBot", "AhrefsBot", "MJ12bot", "DotBot", "PetalBot", "DataForSeoBot", "BLEXBot"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: SEO_CRAWLERS, disallow: "/" },
      { userAgent: "*", allow: "/", disallow: ["/api/", "/admin/"] },
    ],
    sitemap: "https://statecraftcyber.vercel.app/sitemap.xml",
  };
}
