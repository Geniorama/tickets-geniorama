"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { linkVaultEntries, linkVaultEntry, unlinkVaultEntry } from "@/lib/vault-links";
import { getRequiredSession } from "@/lib/auth-helpers";
import { encrypt } from "@/lib/vault-crypto";
import { vaultVisibleUsersWhere } from "@/lib/vault-share-users";
import { notify } from "@/lib/notify";
import { recordActivity, recordUpdate } from "@/lib/activity/record";

const vaultSchema = z.object({
  title:     z.string().min(1, "El título es requerido").max(200),
  username:  z.string().optional(),
  password:  z.string().min(1, "La contraseña es requerida"),
  url:       z.string().url("URL inválida").or(z.literal("")).optional(),
  notes:     z.string().optional(),
  companyId: z.string().optional(),
  siteId:    z.string().optional(),
  serviceId: z.string().optional(),
});

export async function createVaultEntry(formData: FormData) {
  const session = await getRequiredSession();

  const parsed = vaultSchema.safeParse({
    title:     formData.get("title"),
    username:  formData.get("username") || undefined,
    password:  formData.get("password"),
    url:       formData.get("url") || undefined,
    notes:     formData.get("notes") || undefined,
    companyId: formData.get("companyId") || undefined,
    siteId:    formData.get("siteId") || undefined,
    serviceId: formData.get("serviceId") || undefined,
  });

  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const entry = await prisma.vaultEntry.create({
    data: {
      title:      parsed.data.title,
      username:   parsed.data.username ?? null,
      password:   encrypt(parsed.data.password),
      url:        parsed.data.url || null,
      notes:      parsed.data.notes ?? null,
      companyId:  parsed.data.companyId ?? null,
      siteId:     parsed.data.siteId ?? null,
      serviceId:  parsed.data.serviceId ?? null,
      createdById: session.user.id,
    },
  });

  recordActivity({
    entityType: "VAULT_ENTRY",
    entityId: entry.id,
    action: "vault.created",
    label: entry.title,
    actor: session.user,
  });

  revalidatePath("/boveda");
  redirect(`/boveda/${entry.id}`);
}

export async function updateVaultEntry(entryId: string, formData: FormData) {
  const session = await getRequiredSession();

  const entry = await prisma.vaultEntry.findUnique({ where: { id: entryId } });
  if (!entry) return { error: "Entrada no encontrada" };
  if (entry.createdById !== session.user.id) return { error: "Sin permiso" };

  const parsed = vaultSchema.safeParse({
    title:     formData.get("title"),
    username:  formData.get("username") || undefined,
    password:  formData.get("password"),
    url:       formData.get("url") || undefined,
    notes:     formData.get("notes") || undefined,
    companyId: formData.get("companyId") || undefined,
    siteId:    formData.get("siteId") || undefined,
    serviceId: formData.get("serviceId") || undefined,
  });

  if (!parsed.success) return { error: parsed.error.issues[0].message };

  await prisma.vaultEntry.update({
    where: { id: entryId },
    data: {
      title:     parsed.data.title,
      username:  parsed.data.username ?? null,
      password:  encrypt(parsed.data.password),
      url:       parsed.data.url || null,
      notes:     parsed.data.notes ?? null,
      companyId: parsed.data.companyId ?? null,
      siteId:    parsed.data.siteId ?? null,
      serviceId: parsed.data.serviceId ?? null,
    },
  });

  // La contraseña nunca entra en el historial, ni siquiera cifrada: se dice
  // que cambió y basta. Comparar los cifrados tampoco serviría —el mismo
  // secreto cifrado dos veces da textos distintos—, así que se compara lo que
  // se puede: el resto de la ficha.
  recordUpdate({
    entityType: "VAULT_ENTRY",
    entityId: entryId,
    action: "vault.updated",
    label: parsed.data.title,
    before: { name: entry.title, url: entry.url },
    after: { name: parsed.data.title, url: parsed.data.url || null },
    extraFields: ["name", "url"],
    actor: session.user,
  });

  revalidatePath("/boveda");
  revalidatePath(`/boveda/${entryId}`);
  redirect(`/boveda/${entryId}`);
}

export async function deleteVaultEntry(entryId: string) {
  const session = await getRequiredSession();

  const entry = await prisma.vaultEntry.findUnique({ where: { id: entryId } });
  if (!entry) return { error: "Entrada no encontrada" };
  if (entry.createdById !== session.user.id) return { error: "Sin permiso" };

  await prisma.vaultEntry.delete({ where: { id: entryId } });

  recordActivity({
    entityType: "VAULT_ENTRY",
    entityId: entryId,
    action: "vault.deleted",
    label: entry.title,
    actor: session.user,
  });

  revalidatePath("/boveda");
  return { success: true };
}

export async function addVaultShare(entryId: string, userId: string) {
  const session = await getRequiredSession();

  // Compartir puede cualquiera que tenga la entrada: su creador o alguien con
  // quien ya se compartió. Quitar accesos sigue siendo solo del creador.
  const entry = await prisma.vaultEntry.findFirst({
    where: { id: entryId, OR: [{ createdById: session.user.id }, { sharedWith: { some: { userId: session.user.id } } }] },
  });
  if (!entry) return { error: "Sin acceso a esta entrada de Bóveda" };
  if (userId === entry.createdById) return { error: "Esa persona creó la entrada y ya tiene acceso" };

  const allowed = await prisma.user.findFirst({
    where: { AND: [{ id: userId, isActive: true }, vaultVisibleUsersWhere(session.user)] },
    select: { id: true },
  });
  if (!allowed) return { error: "No puedes compartir con ese usuario" };

  // Detectar si es un nuevo acceso para notificar solo una vez
  const existing = await prisma.vaultShare.findUnique({
    where: { vaultEntryId_userId: { vaultEntryId: entryId, userId } },
    select: { vaultEntryId: true },
  });

  await prisma.vaultShare.upsert({
    where: { vaultEntryId_userId: { vaultEntryId: entryId, userId } },
    create: { vaultEntryId: entryId, userId },
    update: {},
  });

  // Notificar al usuario que recibe el acceso (solo si es nuevo).
  // skipGChat: es una notificación de acceso sensible, solo in-app/webhook personal.
  if (!existing) {
    await notify(
      userId,
      "vault_shared",
      "Acceso compartido en la Bóveda",
      `${session.user.name} compartió contigo el acceso: "${entry.title}"`,
      `/boveda/${entryId}`,
      true
    );
  }

  if (!existing) {
    const destinatario = await prisma.user
      .findUnique({ where: { id: userId }, select: { name: true } })
      .catch(() => null);
    recordActivity({
      entityType: "VAULT_ENTRY",
      entityId: entryId,
      action: "vault.shared",
      label: entry.title,
      meta: { note: `Se la compartió a ${destinatario?.name ?? "alguien"}.` },
      actor: session.user,
    });
  }

  revalidatePath(`/boveda/${entryId}`);
  return { success: true };
}

export async function linkVaultToProject(projectId: string, vaultEntryId: string) {
  const session = await getRequiredSession();

  // Verificar acceso a la entrada (solo creador o usuarios con los que se comparte)
  const entry = await prisma.vaultEntry.findFirst({
    where: { id: vaultEntryId, OR: [{ createdById: session.user.id }, { sharedWith: { some: { userId: session.user.id } } }] },
  });
  if (!entry) return { error: "Sin acceso a esta entrada de Bóveda" };

  await linkVaultEntry({ entityType: "PROJECT", entityId: projectId }, vaultEntryId);

  revalidatePath(`/proyectos/${projectId}`);
  return { success: true };
}

export async function unlinkVaultFromProject(projectId: string, vaultEntryId: string) {
  const session = await getRequiredSession();

  // Solo quien tenga acceso a la entrada (creador o compartido) puede desvincularla
  const entry = await prisma.vaultEntry.findFirst({
    where: { id: vaultEntryId, OR: [{ createdById: session.user.id }, { sharedWith: { some: { userId: session.user.id } } }] },
  });
  if (!entry) return { error: "Sin acceso a esta entrada de Bóveda" };

  await unlinkVaultEntry({ entityType: "PROJECT", entityId: projectId }, vaultEntryId);

  revalidatePath(`/proyectos/${projectId}`);
  return { success: true };
}

/**
 * Vincula uno o varios accesos al ticket.
 *
 * Admite una lista porque el selector de la ficha deja marcar varios: enlazar
 * las credenciales de un sitio suele ser «el hosting, el WordPress y el correo»
 * de una sentada, y hacerlo de uno en uno eran tres viajes al servidor.
 */
export async function linkVaultToTicket(ticketId: string, vaultEntryIds: string | string[]) {
  const session = await getRequiredSession();

  const pedidas = Array.isArray(vaultEntryIds) ? vaultEntryIds : [vaultEntryIds];
  const vinculadas = await linkVaultEntries(
    { entityType: "TICKET", entityId: ticketId },
    pedidas,
    session.user.id,
  );
  if (vinculadas === 0) return { error: "Sin acceso a esa entrada de Bóveda" };

  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function unlinkVaultFromTicket(ticketId: string, vaultEntryId: string) {
  const session = await getRequiredSession();

  const entry = await prisma.vaultEntry.findFirst({
    where: { id: vaultEntryId, OR: [{ createdById: session.user.id }, { sharedWith: { some: { userId: session.user.id } } }] },
  });
  if (!entry) return { error: "Sin acceso a esta entrada de Bóveda" };

  await unlinkVaultEntry({ entityType: "TICKET", entityId: ticketId }, vaultEntryId);

  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function removeVaultShare(entryId: string, userId: string) {
  const session = await getRequiredSession();

  const entry = await prisma.vaultEntry.findUnique({ where: { id: entryId } });
  if (!entry) return { error: "Entrada no encontrada" };
  if (entry.createdById !== session.user.id) return { error: "Sin permiso" };

  const { count } = await prisma.vaultShare.deleteMany({
    where: { vaultEntryId: entryId, userId },
  });

  if (count > 0) {
    const destinatario = await prisma.user
      .findUnique({ where: { id: userId }, select: { name: true } })
      .catch(() => null);
    recordActivity({
      entityType: "VAULT_ENTRY",
      entityId: entryId,
      action: "vault.shared",
      label: entry.title,
      meta: { note: `Le quitó el acceso a ${destinatario?.name ?? "alguien"}.` },
      actor: session.user,
    });
  }

  revalidatePath(`/boveda/${entryId}`);
  return { success: true };
}
