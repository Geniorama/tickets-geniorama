/**
 * Herramientas de Revisión web para el servidor MCP: ver las revisiones de
 * sitios y sus comentarios, responderlos y marcarlos como resueltos.
 *
 * Mismo criterio de acceso que la pantalla: `canViewReview` y
 * `reviewVisibilityWhere`, así que cada persona ve solo lo que ya ve en la web.
 * La lectura sirve a clientes y equipo; responder y resolver, solo al equipo.
 *
 * Fuera a propósito: crear o borrar revisiones, tocar el enlace público y
 * borrar comentarios. Mejor hacerlo mirando la pantalla.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { can, canOpenModule } from "@/lib/access/can";
import type { ApiUser } from "@/lib/api/respond";
import { isStaff } from "@/lib/roles";
import { notify } from "@/lib/notify";
import { canViewReview, reviewVisibilityWhere } from "@/lib/web-review/access";
import { groupThreads } from "@/lib/web-review/threads";

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

const NOT_FOUND = "No encuentro esa revisión o no tienes acceso a ella.";

/** Revisión con lo necesario para decidir si el usuario puede verla. */
async function loadReview(user: ApiUser, reviewId: string) {
  const review = await prisma.webReview.findUnique({
    where: { id: reviewId },
    select: {
      id: true, name: true, url: true, environment: true, status: true,
      companyId: true, projectId: true, createdById: true, createdAt: true,
      company: { select: { id: true, name: true } },
      project: { select: { id: true, name: true } },
    },
  });
  if (!review || !(await canViewReview(user, review))) return null;
  return review;
}

const commentSelect = {
  id: true, parentId: true, pagePath: true, selector: true, body: true,
  status: true, guestName: true, createdAt: true, resolvedAt: true,
  author: { select: { name: true, role: true } },
} as const;

export async function registerReviewTools(server: McpServer, user: ApiUser, canWrite: boolean): Promise<void> {
  // Equipo: necesita el módulo Proyectos. Cliente: el módulo les abre sus revisiones.
  if (!(await canOpenModule(user, "PROYECTOS"))) return;

  const staff = isStaff(user.role);
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

  server.registerTool(
    "review_list",
    {
      title: "Revisión web: listar revisiones",
      description:
        "Revisiones de sitios web (URLs de pruebas o producción) con comentarios. Por defecto solo las abiertas. Trae cuántos comentarios quedan por resolver.",
      inputSchema: {
        companyId: z.string().optional(),
        projectId: z.string().optional(),
        status: z.enum(["OPEN", "CLOSED"]).optional().describe("Por defecto OPEN"),
        search: z.string().optional().describe("Parte del nombre o de la URL"),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: readOnly,
    },
    async ({ companyId, projectId, status, search, limit }) => {
      const q = search?.trim();
      const visible = await reviewVisibilityWhere(user);
      const rows = await prisma.webReview.findMany({
        where: {
          AND: [
            visible,
            { status: status ?? "OPEN" },
            ...(companyId ? [{ companyId }] : []),
            ...(projectId ? [{ projectId }] : []),
            ...(q
              ? [{ OR: [
                  { name: { contains: q, mode: "insensitive" as const } },
                  { url: { contains: q, mode: "insensitive" as const } },
                ] }]
              : []),
          ],
        },
        select: {
          id: true, name: true, url: true, environment: true, status: true, createdAt: true,
          company: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
          comments: { where: { parentId: null }, select: { status: true } },
        },
        orderBy: { createdAt: "desc" },
        take: limit ?? 50,
      });

      return ok({
        reviews: rows.map(({ comments, createdAt, ...r }) => ({
          ...r,
          createdAt: createdAt.toISOString(),
          openComments: comments.filter((c) => c.status === "OPEN").length,
          resolvedComments: comments.filter((c) => c.status === "RESOLVED").length,
        })),
      });
    },
  );

  server.registerTool(
    "review_get",
    {
      title: "Revisión web: ver una revisión",
      description: "Detalle de una revisión: URL, entorno, estado y conteo de comentarios abiertos y resueltos.",
      inputSchema: { reviewId: z.string() },
      annotations: readOnly,
    },
    async ({ reviewId }) => {
      const review = await loadReview(user, reviewId);
      if (!review) return fail(NOT_FOUND);

      const grouped = await prisma.webReviewComment.groupBy({
        by: ["status"],
        where: { reviewId, parentId: null },
        _count: { _all: true },
      });
      const count = (s: "OPEN" | "RESOLVED") => grouped.find((g) => g.status === s)?._count._all ?? 0;

      return ok({
        review: {
          id: review.id, name: review.name, url: review.url, environment: review.environment,
          status: review.status, company: review.company, project: review.project,
          createdAt: review.createdAt.toISOString(),
          openComments: count("OPEN"), resolvedComments: count("RESOLVED"),
        },
      });
    },
  );

  server.registerTool(
    "review_list_comments",
    {
      title: "Revisión web: listar comentarios",
      description:
        "Comentarios de una revisión en hilos (cada comentario con sus respuestas), del más antiguo al más nuevo, " +
        "que es el orden de los pines numerados de la pantalla. Cada uno trae la página (`pagePath`, relativa a la URL " +
        "de la revisión) y el `selector` CSS del elemento sobre el que se comentó, para ubicarlo en el código.",
      inputSchema: {
        reviewId: z.string(),
        status: z.enum(["OPEN", "RESOLVED", "ALL"]).optional().describe("Por defecto OPEN: solo lo pendiente"),
        pagePath: z.string().optional().describe("Solo los de esa página, p. ej. /contacto"),
      },
      annotations: readOnly,
    },
    async ({ reviewId, status, pagePath }) => {
      const review = await loadReview(user, reviewId);
      if (!review) return fail(NOT_FOUND);

      const rows = await prisma.webReviewComment.findMany({
        where: { reviewId },
        orderBy: { createdAt: "asc" },
        take: 1000,
        select: commentSelect,
      });

      const want = status ?? "OPEN";
      const threads = groupThreads(rows)
        // El número del pin cuenta todos los comentarios de la revisión, como en
        // la pantalla; por eso se asigna antes de filtrar.
        .map((t, i) => ({ ...t, pin: i + 1 }))
        .filter((t) => (want === "ALL" || t.status === want) && (!pagePath || t.pagePath === pagePath));

      const who = (r: (typeof rows)[number]) => r.author?.name ?? r.guestName ?? "Invitado";
      return ok({
        review: { id: review.id, name: review.name, url: review.url, status: review.status },
        comments: threads.map((t) => ({
          id: t.id,
          pin: t.pin,
          status: t.status,
          pagePath: t.pagePath,
          // La URL completa de la página comentada, lista para abrirla.
          pageUrl: new URL(t.pagePath, review.url).toString(),
          selector: t.selector,
          author: who(t),
          body: t.body,
          createdAt: t.createdAt.toISOString(),
          resolvedAt: t.resolvedAt?.toISOString() ?? null,
          replies: t.replies.map((r) => ({
            id: r.id, author: who(r), body: r.body, createdAt: r.createdAt.toISOString(),
          })),
        })),
      });
    },
  );

  if (!canWrite || !staff) return;
  const canEdit = await can(user, "PROYECTOS", "editar");
  if (!canEdit) return;

  server.registerTool(
    "review_reply",
    {
      title: "Revisión web: responder un comentario",
      description: "Responde en el hilo de un comentario. Avisa a quien creó la revisión. No se puede en revisiones cerradas.",
      inputSchema: {
        reviewId: z.string(),
        commentId: z.string().describe("El id del comentario raíz (no de una respuesta)"),
        body: z.string().trim().min(1).max(4000),
      },
      annotations: write,
    },
    async ({ reviewId, commentId, body }) => {
      const review = await loadReview(user, reviewId);
      if (!review) return fail(NOT_FOUND);
      if (review.status === "CLOSED") return fail("La revisión está cerrada: ya no admite comentarios.");

      const parent = await prisma.webReviewComment.findFirst({
        where: { id: commentId, reviewId, parentId: null },
        select: { id: true, pagePath: true },
      });
      if (!parent) return fail("El comentario no existe o es una respuesta; usa el id del comentario raíz.");

      const created = await prisma.webReviewComment.create({
        data: { reviewId, parentId: parent.id, pagePath: parent.pagePath, body, authorId: user.id },
        select: { id: true, createdAt: true },
      });

      if (review.createdById !== user.id) {
        void notify(
          review.createdById,
          "review_comment",
          "Nuevo comentario en una revisión",
          `${user.name} comentó en «${review.name}»: ${body.slice(0, 140)}`,
          `/revisiones/${review.id}`,
        );
      }
      return ok({ reply: { id: created.id, createdAt: created.createdAt.toISOString() } });
    },
  );

  server.registerTool(
    "review_set_comment_status",
    {
      title: "Revisión web: resolver o reabrir un comentario",
      description: "Marca un comentario como resuelto (RESOLVED) o lo reabre (OPEN). Úsalo cuando el cambio pedido ya está hecho.",
      inputSchema: {
        reviewId: z.string(),
        commentId: z.string().describe("El id del comentario raíz"),
        status: z.enum(["OPEN", "RESOLVED"]),
      },
      annotations: write,
    },
    async ({ reviewId, commentId, status }) => {
      const review = await loadReview(user, reviewId);
      if (!review) return fail(NOT_FOUND);

      const updated = await prisma.webReviewComment.updateMany({
        where: { id: commentId, reviewId, parentId: null },
        data: { status, resolvedAt: status === "RESOLVED" ? new Date() : null },
      });
      return updated.count ? ok({ id: commentId, status }) : fail("El comentario no existe o es una respuesta.");
    },
  );
}
