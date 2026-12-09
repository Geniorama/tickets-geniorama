import type { MetadataRoute } from "next";

/**
 * Manifest de la PWA: es lo que hace que Android ofrezca «Instalar app» y que
 * iOS abra la web instalada como una app y no como una pestaña de Safari.
 *
 * Arranca en el chat porque es para lo que se instala en el móvil. El
 * `scope` es toda la app: así los enlaces de las notificaciones (tickets,
 * tareas…) se abren dentro de la app instalada y no en el navegador.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Geniorama Tickets",
    short_name: "Geniorama",
    description: "Tickets, tareas y chat del equipo Geniorama",
    id: "/",
    start_url: "/chat",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#fd1384",
    lang: "es",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
