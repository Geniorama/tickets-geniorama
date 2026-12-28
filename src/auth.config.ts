import type { NextAuthConfig } from "next-auth";

/**
 * Configuración edge-compatible de NextAuth.
 * NO debe importar prisma, bcrypt ni ningún módulo de Node.js.
 * Solo se usa en el middleware.
 */
export const authConfig = {
  pages: {
    signIn: "/login",
  },
  session: { strategy: "jwt" as const },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isApiAuth =
        nextUrl.pathname.startsWith("/api/auth") ||
        nextUrl.pathname.startsWith("/api/logout");
      const isAuthRoute =
        nextUrl.pathname.startsWith("/login") ||
        nextUrl.pathname.startsWith("/set-password") ||
        nextUrl.pathname.startsWith("/forgot-password");

      if (isApiAuth) return true;

      // La página de pago en línea de un cobro: la abre el cliente, que no
      // tiene cuenta. Lo que la protege es la llave larga de su dirección.
      if (nextUrl.pathname.startsWith("/pagar/")) return true;

      // La política de privacidad se lee sin cuenta. Mientras sea borrador, la
      // propia página se la niega a quien no sea administrador.
      if (nextUrl.pathname === "/privacidad") return true;

      // Enlace público de una revisión web: lo abre quien no tiene cuenta. Lo
      // protege la llave larga de la dirección y que el equipo lo mantenga activo.
      if (nextUrl.pathname.startsWith("/r/")) return true;

      // El widget del asistente en otros sitios: el script y el chat del
      // iframe no tienen sesión (la cookie no llega a un iframe de terceros);
      // se identifican con su propio token. /embed/conectar sí pide sesión.
      if (nextUrl.pathname === "/embed/widget.js" || nextUrl.pathname === "/embed/asistente") return true;

      if (isAuthRoute) {
        // /set-password siempre accesible (no redirigir al dashboard si está logueado)
        if (isLoggedIn && nextUrl.pathname.startsWith("/login")) {
          return Response.redirect(new URL("/dashboard", nextUrl));
        }
        return true;
      }

      if (!isLoggedIn) {
        return false; // NextAuth redirige a pages.signIn automáticamente
      }

      return true;
    },
  },
  providers: [], // los providers reales van en auth.ts
} satisfies NextAuthConfig;
