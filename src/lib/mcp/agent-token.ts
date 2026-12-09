/**
 * El pase MCP que GenIA entrega al agente cuando escribe alguien del equipo.
 *
 * El agente vive en n8n y las acciones (crear un ticket, mover una tarea,
 * apuntar una oportunidad…) ya existen como herramientas del servidor MCP. Para
 * que las use **con los permisos de quien le escribe** y no con los de una
 * cuenta de servicio, la plataforma firma, con cada mensaje, un token corto
 * ligado a esa persona. n8n lo pone como `Authorization: Bearer` en su cliente
 * MCP y `/api/mcp` lo acepta igual que un token OAuth.
 *
 * Es el mismo patrón que `issueClientToken` para los clientes:
 *
 *   · Va firmado con AUTH_SECRET y atado a la llave del agente que lo pidió.
 *     Sin una firma de este servidor, nadie puede inventar uno.
 *   · Vive minutos, no días. Cada mensaje trae uno nuevo.
 *   · No se guarda nada: se comprueba al usarlo. Y al usarlo se vuelve a mirar
 *     que la llave siga activa y que la persona siga activa y sea del equipo,
 *     así que apagar cualquiera de las dos lo corta al instante.
 *   · Solo el equipo. Un cliente nunca tiene este pase, aunque alguien
 *     fabricara uno: se rechaza por rol.
 *   · Escribe solo si la llave del agente tiene el permiso «write». Es el
 *     interruptor para dejar a GenIA en solo consulta.
 */

import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { OAuthActor } from "@/lib/oauth/server";
import type { OAuthScope } from "@/lib/oauth/config";

export const AGENT_MCP_PREFIX = "gnra_";
/** Cubre una respuesta larga con varias herramientas; el siguiente mensaje trae otro. */
const TTL_MS = 30 * 60 * 1000;

type Payload = { k: string; u: string; w: 0 | 1; e: number };

function sign(body: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET no está definida: no se pueden firmar los tokens MCP del agente");
  return crypto.createHmac("sha256", secret).update(`agent-mcp:${body}`).digest("base64url");
}

/** `write`: si la llave del agente puede escribir. Lo decide quien configura el agente, no el mensaje. */
export function issueAgentMcpToken(input: {
  keyId: string;
  userId: string;
  write: boolean;
}): { token: string; expiresAt: string } {
  const exp = Date.now() + TTL_MS;
  const payload: Payload = { k: input.keyId, u: input.userId, w: input.write ? 1 : 0, e: exp };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${AGENT_MCP_PREFIX}${body}.${sign(body)}`, expiresAt: new Date(exp).toISOString() };
}

export function parseAgentMcpToken(token: string): Payload | null {
  if (!token.startsWith(AGENT_MCP_PREFIX)) return null;
  const [body, sig, ...rest] = token.slice(AGENT_MCP_PREFIX.length).split(".");
  if (!body || !sig || rest.length > 0) return null;

  let expected: Buffer;
  try {
    expected = Buffer.from(sign(body));
  } catch {
    return null;
  }
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as Partial<Payload>;
    if (typeof p.k !== "string" || typeof p.u !== "string" || typeof p.e !== "number") return null;
    if (p.e < Date.now()) return null;
    return { k: p.k, u: p.u, w: p.w === 1 ? 1 : 0, e: p.e };
  } catch {
    return null;
  }
}

/**
 * Quién habla, si el Bearer es un pase de GenIA válido. `null` si no lo es (o
 * si no es de este tipo: el llamador prueba entonces con OAuth).
 */
export async function authenticateAgentBearer(req: Request): Promise<OAuthActor | null> {
  // El pase va en la cabecera Authorization o, para clientes que no pueden cambiar la
  // cabecera en cada mensaje (el nodo MCP Client de n8n solo admite credenciales
  // fijas), en la URL: /api/mcp?pass=gnra_… Solo se acepta ese tipo de token.
  let token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(AGENT_MCP_PREFIX)) {
    try {
      token = new URL(req.url).searchParams.get("pass")?.trim() ?? "";
    } catch {
      token = "";
    }
  }
  const payload = parseAgentMcpToken(token);
  if (!payload) return null;

  const [key, user] = await Promise.all([
    prisma.apiKey
      .findFirst({
        where: {
          id: payload.k,
          isActive: true,
          scopes: { has: "agent" },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          user: { role: { not: "CLIENTE" } },
        },
        select: { id: true, scopes: true },
      })
      .catch(() => null),
    prisma.user
      .findFirst({
        where: { id: payload.u, isActive: true, role: { not: "CLIENTE" } },
        select: { id: true, name: true, email: true, role: true },
      })
      .catch(() => null),
  ]);
  if (!key || !user) return null;

  // Aunque el pase diga `w`, la llave manda: si le quitaron «write» después, ya no escribe
  const scopes: OAuthScope[] = payload.w === 1 && key.scopes.includes("write") ? ["read", "write"] : ["read"];
  return {
    grantId: `agent:${key.id}`,
    clientId: `agent:${key.id}`,
    clientName: "GenIA",
    scopes,
    expiresAt: Math.floor(payload.e / 1000),
    user,
  };
}
