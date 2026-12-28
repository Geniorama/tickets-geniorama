"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { notify } from "@/lib/notify";
import { signProxyToken } from "@/lib/web-review/token";
import { isStaff } from "@/lib/roles";
import { canManageReviews, canViewReview } from "@/lib/web-review/access";
import { parseReviewUrl, assertPublicUrl, UnsafeUrlError } from "@/lib/web-review/safe-url";
import type { NewAnchor, ReviewComment, ReviewRef } from "@/lib/web-review/types";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MSG_FORBIDDEN = "No tienes permiso para hacer esto.";

// ─── Revisiones ──────────────────────────────────────────────────────────────

const reviewSchema = z.object({
  name: z.string().trim().min(1, "El nombre es requerido").max(200),
  url: z.string().trim().min(1, "La URL es requerida").max(2000),
  environment: z.enum(["TEST", "PRODUCTION"]),
  companyId: z.string().nullish(),
  projectId: z.string().nullish(),
  siteId: z.string().nullish(),
});

export type ReviewInput = z.input<typeof reviewSchema>;

async function sessionUser() {
  const session = await auth();
  return session?.user ?? null;
}

/** Empresa de la revisión: la elegida, o la del proyecto/sitio al que cuelga. */
async function resolveCompany(input: z.output<typeof reviewSchema>): Promise<string | null> {
  if (input.companyId) return input.companyId;
  if (input.projectId) {
    const p = await prisma.project.findUnique({ where: { id: input.projectId }, select: { companyId: true } });
    if (p?.companyId) return p.companyId;
  }
  if (input.siteId) {
    const s = await prisma.site.findUnique({ where: { id: input.siteId }, select: { companyId: true } });
    if (s?.companyId) return s.companyId;
  }
  return null;
}

async function validateInput(raw: ReviewInput): Promise<Result<{ data: z.output<typeof reviewSchema>; companyId: string | null }>> {
  const parsed = reviewSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    await assertPublicUrl(parsed.data.url);
  } catch (err) {
    return { ok: false, error: err instanceof UnsafeUrlError ? err.message : "La URL no es válida" };
  }
  return { ok: true, data: parsed.data, companyId: await resolveCompany(parsed.data) };
}

export async function createWebReview(raw: ReviewInput): Promise<Result<{ id: string }>> {
  const user = await sessionUser();
  if (!user || !(await canManageReviews(user))) return { ok: false, error: MSG_FORBIDDEN };

  const v = await validateInput(raw);
  if (!v.ok) return v;

  const review = await prisma.webReview.create({
    data: {
      name: v.data.name,
      url: parseReviewUrl(v.data.url).toString(),
      environment: v.data.environment,
      companyId: v.companyId,
      projectId: v.data.projectId || null,
      siteId: v.data.siteId || null,
      createdById: user.id,
    },
    select: { id: true },
  });

  revalidatePath("/revisiones");
  return { ok: true, id: review.id };
}

export async function updateWebReview(id: string, raw: ReviewInput): Promise<Result> {
  const user = await sessionUser();
  if (!user || !(await canManageReviews(user))) return { ok: false, error: MSG_FORBIDDEN };

  const existing = await prisma.webReview.findUnique({ where: { id }, select: { companyId: true, projectId: true } });
  if (!existing || !(await canViewReview(user, existing))) return { ok: false, error: "Revisión no encontrada." };

  const v = await validateInput(raw);
  if (!v.ok) return v;

  await prisma.webReview.update({
    where: { id },
    data: {
      name: v.data.name,
      url: parseReviewUrl(v.data.url).toString(),
      environment: v.data.environment,
      companyId: v.companyId,
      projectId: v.data.projectId || null,
      siteId: v.data.siteId || null,
    },
  });

  revalidatePath("/revisiones");
  revalidatePath(`/revisiones/${id}`);
  return { ok: true };
}

export async function deleteWebReview(id: string): Promise<Result> {
  const user = await sessionUser();
  if (!user || !(await canManageReviews(user))) return { ok: false, error: MSG_FORBIDDEN };

  const review = await prisma.webReview.findUnique({
    where: { id },
    select: { name: true, companyId: true, projectId: true },
  });
  if (!review || !(await canViewReview(user, review))) return { ok: false, error: "Revisión no encontrada." };

  await prisma.webReview.delete({ where: { id } });

  revalidatePath("/revisiones");
  return { ok: true };
}

export async function setWebReviewStatus(id: string, status: "OPEN" | "CLOSED"): Promise<Result> {
  const user = await sessionUser();
  if (!user || !(await canManageReviews(user))) return { ok: false, error: MSG_FORBIDDEN };

  const review = await prisma.webReview.findUnique({ where: { id }, select: { companyId: true, projectId: true } });
  if (!review || !(await canViewReview(user, review))) return { ok: false, error: "Revisión no encontrada." };

  await prisma.webReview.update({ where: { id }, data: { status } });
  revalidatePath("/revisiones");
  revalidatePath(`/revisiones/${id}`);
  return { ok: true };
}

/** Activa, desactiva o regenera el enlace público. Regenerar invalida el anterior. */
export async function setWebReviewShare(
  id: string,
  change: { enabled?: boolean; rotate?: boolean },
): Promise<Result<{ shareToken: string | null; shareEnabled: boolean }>> {
  const user = await sessionUser();
  if (!user || !(await canManageReviews(user))) return { ok: false, error: MSG_FORBIDDEN };

  const review = await prisma.webReview.findUnique({
    where: { id },
    select: { companyId: true, projectId: true, shareToken: true, shareEnabled: true },
  });
  if (!review || !(await canViewReview(user, review))) return { ok: false, error: "Revisión no encontrada." };

  const enabled = change.enabled ?? review.shareEnabled;
  const needsToken = enabled && (!review.shareToken || change.rotate);
  const shareToken = needsToken ? randomBytes(24).toString("base64url") : review.shareToken;

  await prisma.webReview.update({ where: { id }, data: { shareEnabled: enabled, shareToken } });
  revalidatePath(`/revisiones/${id}`);
  return { ok: true, shareToken, shareEnabled: enabled };
}

// ─── Comentarios ─────────────────────────────────────────────────────────────

type Resolved = {
  review: { id: string; name: string; status: "OPEN" | "CLOSED"; createdById: string };
  user: { id: string; role: "ADMINISTRADOR" | "COLABORADOR" | "CLIENTE"; name?: string | null } | null;
  guest: boolean;
};

/** Quién es quien llama y si puede ver la revisión: sesión o enlace público. */
async function resolve(ref: ReviewRef): Promise<Resolved | null> {
  if (ref.shareToken) {
    if (ref.shareToken.length < 20) return null;
    const review = await prisma.webReview.findFirst({
      where: { shareToken: ref.shareToken, shareEnabled: true },
      select: { id: true, name: true, status: true, createdById: true },
    });
    return review ? { review, user: null, guest: true } : null;
  }

  const user = await sessionUser();
  if (!user || !ref.reviewId) return null;
  const review = await prisma.webReview.findUnique({
    where: { id: ref.reviewId },
    select: { id: true, name: true, status: true, createdById: true, companyId: true, projectId: true },
  });
  if (!review || !(await canViewReview(user, review))) return null;
  return { review, user, guest: false };
}

const anchorSchema = z.object({
  pagePath: z.string().min(1).max(500),
  selector: z.string().max(800).nullable(),
  offsetX: z.number().min(-10).max(110).nullable(),
  offsetY: z.number().min(-10).max(110).nullable(),
  docX: z.number().min(0).max(100).nullable(),
  docY: z.number().min(0).max(1_000_000).nullable(),
  viewportWidth: z.number().int().min(100).max(10_000).nullable(),
});

const guestSchema = z.object({
  name: z.string().trim().min(2, "Escribe tu nombre").max(80),
  email: z.union([z.literal(""), z.string().trim().email("Correo no válido").max(200)]).optional(),
});

const bodySchema = z.string().trim().min(1, "Escribe un comentario").max(4000, "El comentario es demasiado largo");

type CommentRow = {
  id: string; parentId: string | null; pagePath: string; selector: string | null;
  offsetX: number | null; offsetY: number | null; docX: number | null; docY: number | null;
  body: string; authorId: string | null; status: "OPEN" | "RESOLVED"; guestName: string | null; createdAt: Date;
  author: { name: string; role: string } | null;
};

function toDto(row: CommentRow): ReviewComment {
  return {
    id: row.id,
    parentId: row.parentId,
    pagePath: row.pagePath,
    selector: row.selector,
    offsetX: row.offsetX,
    offsetY: row.offsetY,
    docX: row.docX,
    docY: row.docY,
    body: row.body,
    authorId: row.authorId,
    status: row.status,
    authorName: row.author?.name ?? row.guestName ?? "Invitado",
    isGuest: !row.author,
    isTeam: row.author ? row.author.role !== "CLIENTE" : false,
    createdAt: row.createdAt.toISOString(),
  };
}

const commentSelect = {
  id: true, parentId: true, pagePath: true, selector: true, offsetX: true, offsetY: true,
  docX: true, docY: true, body: true, authorId: true, status: true, guestName: true, createdAt: true,
  author: { select: { name: true, role: true } },
} as const;

export async function listReviewComments(ref: ReviewRef): Promise<Result<{ comments: ReviewComment[]; status: "OPEN" | "CLOSED" }>> {
  const r = await resolve(ref);
  if (!r) return { ok: false, error: "No tienes acceso a esta revisión." };

  const rows = await prisma.webReviewComment.findMany({
    where: { reviewId: r.review.id },
    orderBy: { createdAt: "asc" },
    take: 1000,
    select: commentSelect,
  });
  return { ok: true, comments: rows.map(toDto), status: r.review.status };
}

export async function addReviewComment(
  ref: ReviewRef,
  input: { body: string; anchor?: NewAnchor; parentId?: string; guest?: { name: string; email?: string } },
): Promise<Result<{ comment: ReviewComment }>> {
  const r = await resolve(ref);
  if (!r) return { ok: false, error: "No tienes acceso a esta revisión." };
  if (r.review.status === "CLOSED") return { ok: false, error: "La revisión está cerrada: ya no admite comentarios." };

  const body = bodySchema.safeParse(input.body);
  if (!body.success) return { ok: false, error: body.error.issues[0].message };

  let guestName: string | null = null;
  let guestEmail: string | null = null;
  if (r.guest) {
    const g = guestSchema.safeParse(input.guest ?? {});
    if (!g.success) return { ok: false, error: g.error.issues[0].message };
    guestName = g.data.name;
    guestEmail = g.data.email || null;
  }

  let data: { pagePath: string; selector: string | null; offsetX: number | null; offsetY: number | null; docX: number | null; docY: number | null; viewportWidth: number | null; parentId: string | null };
  if (input.parentId) {
    const parent = await prisma.webReviewComment.findFirst({
      where: { id: input.parentId, reviewId: r.review.id, parentId: null },
      select: { id: true, pagePath: true },
    });
    if (!parent) return { ok: false, error: "El comentario ya no existe." };
    data = { pagePath: parent.pagePath, selector: null, offsetX: null, offsetY: null, docX: null, docY: null, viewportWidth: null, parentId: parent.id };
  } else {
    const anchor = anchorSchema.safeParse(input.anchor);
    if (!anchor.success) return { ok: false, error: "No se pudo ubicar el comentario en la página." };
    // El hash no identifica la página; el origen tampoco: solo ruta + query.
    data = { ...anchor.data, pagePath: anchor.data.pagePath.split("#")[0], parentId: null };
  }

  const row = await prisma.webReviewComment.create({
    data: { ...data, reviewId: r.review.id, body: body.data, authorId: r.user?.id ?? null, guestName, guestEmail },
    select: commentSelect,
  });

  // Avisa a quien creó la revisión (si no es quien comenta).
  if (r.review.createdById !== r.user?.id) {
    const who = r.user?.name ?? guestName ?? "Alguien";
    void notify(
      r.review.createdById,
      "review_comment",
      "Nuevo comentario en una revisión",
      `${who} comentó en «${r.review.name}»: ${body.data.slice(0, 140)}`,
      `/revisiones/${r.review.id}`,
    );
  }

  return { ok: true, comment: toDto(row) };
}

export async function setReviewCommentStatus(
  ref: ReviewRef,
  commentId: string,
  status: "OPEN" | "RESOLVED",
): Promise<Result> {
  const r = await resolve(ref);
  if (!r || r.guest) return { ok: false, error: MSG_FORBIDDEN };

  const updated = await prisma.webReviewComment.updateMany({
    where: { id: commentId, reviewId: r.review.id, parentId: null },
    data: { status, resolvedAt: status === "RESOLVED" ? new Date() : null },
  });
  return updated.count ? { ok: true } : { ok: false, error: "El comentario ya no existe." };
}

export async function deleteReviewComment(ref: ReviewRef, commentId: string): Promise<Result> {
  const r = await resolve(ref);
  if (!r || !r.user) return { ok: false, error: MSG_FORBIDDEN };

  const comment = await prisma.webReviewComment.findFirst({
    where: { id: commentId, reviewId: r.review.id },
    select: { authorId: true },
  });
  if (!comment) return { ok: false, error: "El comentario ya no existe." };

  // El autor borra lo suyo; el equipo, cualquiera.
  if (comment.authorId !== r.user.id && !isStaff(r.user.role)) return { ok: false, error: MSG_FORBIDDEN };

  await prisma.webReviewComment.delete({ where: { id: commentId } });
  return { ok: true };
}

/** Llave del proxy para el iframe: la pide la página después de comprobar el acceso. */
export async function getProxyToken(ref: ReviewRef): Promise<Result<{ token: string }>> {
  const r = await resolve(ref);
  if (!r) return { ok: false, error: "No tienes acceso a esta revisión." };
  return { ok: true, token: signProxyToken(r.review.id) };
}
