/**
 * Asocia el remitente de un correo o WhatsApp a un cliente, su empresa y un
 * plan vigente. Si no hay coincidencia única, el ticket nace igual y el admin
 * lo vincula después.
 */

import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/crm/phone";
import { getClientActivePlans } from "@/lib/plans.server";

export type SenderMatch = {
  clientId: string | null;
  clientName: string | null;
  clientEmail: string | null;
  companyId: string | null;
  companyName: string | null;
  planId: string | null;
  siteId: string | null;
};

const clientSelect = {
  id: true,
  name: true,
  email: true,
  companies: {
    where: { isActive: true },
    select: { id: true, name: true },
  },
} as const;

function emptyMatch(): SenderMatch {
  return {
    clientId: null,
    clientName: null,
    clientEmail: null,
    companyId: null,
    companyName: null,
    planId: null,
    siteId: null,
  };
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const email = raw?.trim().toLowerCase() ?? "";
  if (!email || !email.includes("@")) return null;
  return email;
}

export function normalizeInboundPhone(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return null;
  // WhatsApp manda el indicativo sin «+» (`57300…`). Un número local de 10
  // dígitos se interpreta con el indicativo por defecto de `normalizePhone`.
  const candidate =
    digits.startsWith("+") || digits.startsWith("00") || digits.replace(/^\+/, "").length >= 11
      ? (digits.startsWith("+") ? digits : `+${digits.replace(/^00/, "")}`)
      : digits;
  const r = normalizePhone(candidate);
  return r.ok ? r.e164 : null;
}

async function uniqueClient(where: { email?: string; whatsappPhone?: string }) {
  const found = await prisma.user.findMany({
    where: { ...where, role: "CLIENTE", isActive: true },
    select: clientSelect,
    take: 2,
  });
  return found.length === 1 ? found[0] : null;
}

async function clientFromContact(opts: { email?: string | null; phone?: string | null }) {
  const or = [
    ...(opts.email ? [{ email: { equals: opts.email, mode: "insensitive" as const } }] : []),
    ...(opts.phone ? [{ phone: opts.phone }] : []),
  ];
  if (or.length === 0) return null;

  const contacts = await prisma.contact.findMany({
    where: { isActive: true, userId: { not: null }, OR: or },
    select: { userId: true, companyId: true, company: { select: { id: true, name: true, isActive: true } } },
    take: 3,
  });
  const userIds = [...new Set(contacts.map((c) => c.userId).filter((id): id is string => Boolean(id)))];
  if (userIds.length !== 1) return null;

  const user = await prisma.user.findFirst({
    where: { id: userIds[0], role: "CLIENTE", isActive: true },
    select: clientSelect,
  });
  return user;
}

async function companyOnlyFromContact(opts: { email?: string | null; phone?: string | null }) {
  const or = [
    ...(opts.email ? [{ email: { equals: opts.email, mode: "insensitive" as const } }] : []),
    ...(opts.phone ? [{ phone: opts.phone }] : []),
  ];
  if (or.length === 0) return null;

  const contacts = await prisma.contact.findMany({
    where: { isActive: true, company: { isActive: true }, OR: or },
    select: { company: { select: { id: true, name: true } } },
    take: 3,
  });
  const companies = [...new Map(contacts.map((c) => [c.company.id, c.company])).values()];
  return companies.length === 1 ? companies[0] : null;
}

async function resolvePlanAndSite(clientId: string | null, companyId: string | null) {
  let planId: string | null = null;
  let resolvedCompanyId = companyId;
  let companyName: string | null = null;

  if (clientId) {
    const plans = await getClientActivePlans(clientId);
    if (plans.length > 0) {
      planId = plans[0].id;
      resolvedCompanyId = plans[0].companyId;
      companyName = plans[0].companyName;
    }
  }

  if (!planId && resolvedCompanyId) {
    const plans = await prisma.plan.findMany({
      where: { companyId: resolvedCompanyId, isActive: true },
      select: { id: true },
      take: 2,
    });
    if (plans.length === 1) planId = plans[0].id;
  }

  let siteId: string | null = null;
  if (resolvedCompanyId) {
    const sites = await prisma.site.findMany({
      where: { companyId: resolvedCompanyId, isActive: true },
      select: { id: true },
      take: 2,
    });
    if (sites.length === 1) siteId = sites[0].id;
  }

  if (resolvedCompanyId && !companyName) {
    const company = await prisma.company.findUnique({
      where: { id: resolvedCompanyId },
      select: { name: true },
    });
    companyName = company?.name ?? null;
  }

  return { planId, siteId, companyId: resolvedCompanyId, companyName };
}

export async function matchInboundSender(opts: {
  email?: string | null;
  phone?: string | null;
}): Promise<SenderMatch> {
  const email = normalizeEmail(opts.email);
  const phone = normalizeInboundPhone(opts.phone);

  const byEmail = email ? await uniqueClient({ email }) : null;
  const byPhone = !byEmail && phone ? await uniqueClient({ whatsappPhone: phone }) : null;
  const byContact = !byEmail && !byPhone ? await clientFromContact({ email, phone }) : null;
  const client = byEmail ?? byPhone ?? byContact;

  if (client) {
    const preferredCompany =
      client.companies.length === 1
        ? client.companies[0]
        : client.companies[0] ?? null;
    const resolved = await resolvePlanAndSite(client.id, preferredCompany?.id ?? null);
    return {
      clientId: client.id,
      clientName: client.name,
      clientEmail: client.email,
      companyId: resolved.companyId ?? preferredCompany?.id ?? null,
      companyName: resolved.companyName ?? preferredCompany?.name ?? null,
      planId: resolved.planId,
      siteId: resolved.siteId,
    };
  }

  const company = await companyOnlyFromContact({ email, phone });
  if (!company) return emptyMatch();

  const resolved = await resolvePlanAndSite(null, company.id);
  return {
    ...emptyMatch(),
    companyId: company.id,
    companyName: resolved.companyName ?? company.name,
    planId: resolved.planId,
    siteId: resolved.siteId,
  };
}

/** Usuario staff al que se atribuyen los tickets sin cliente reconocido. */
export async function inboundFallbackAuthor(): Promise<{ id: string; name: string } | null> {
  const configured = process.env.INTEGRATION_INBOUND_USER_ID?.trim();
  if (configured) {
    const user = await prisma.user.findFirst({
      where: { id: configured, isActive: true },
      select: { id: true, name: true },
    });
    if (user) return user;
  }

  return prisma.user.findFirst({
    where: { role: "ADMINISTRADOR", isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
  });
}
