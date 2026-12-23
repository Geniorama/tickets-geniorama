/**
 * Exclusión mutua entre peticiones con un bloqueo de aviso de Postgres.
 *
 * El bloqueo es de transacción (`pg_advisory_xact_lock`), no de sesión: con un
 * pool, uno de sesión puede quedarse tomado en una conexión que ya usa otro.
 * Este se suelta siempre al cerrar la transacción, también si el proceso muere.
 *
 * La transacción solo sostiene el bloqueo. El trabajo escribe con el cliente
 * `prisma` normal a propósito: si algo falla a la mitad, lo que ya ocurrió
 * fuera de la base (un correo enviado, un archivo subido) tiene que seguir
 * registrado, y un rollback lo borraría.
 *
 * Por eso va en un pool propio y pequeño. Si compartiera el de la app, varias
 * peticiones podrían ocupar todas las conexiones con su bloqueo y quedarse
 * esperando, cada una, la conexión que necesitan para trabajar.
 */

import type { PrismaClient } from "@/generated/prisma";
import { createPrismaClient } from "@/lib/prisma";

const LOCK_POOL_SIZE = 5;
/** Espera máxima por una conexión libre del pool de bloqueos. */
const MAX_WAIT_MS = 15_000;
/** Espera máxima a que otra petición suelte el mismo bloqueo. */
const LOCK_TIMEOUT_MS = 120_000;
/** Vida máxima de la transacción: subir varios videos lleva minutos. */
const TRANSACTION_TIMEOUT_MS = 300_000;

const globalForLocks = globalThis as unknown as { prismaLocks: PrismaClient | undefined };

// Se crea al primer uso: la mayoría de procesos nunca toma un bloqueo.
function lockClient(): PrismaClient {
  return (globalForLocks.prismaLocks ??= createPrismaClient(LOCK_POOL_SIZE));
}

/** Lanza si la transacción que sostiene el bloqueo ya no está viva. */
export type AssertLockHeld = () => Promise<void>;

/**
 * Ejecuta `work` con el bloqueo `key` tomado. Lanza si no lo consigue a tiempo.
 *
 * Prisma no puede interrumpir `work` si la transacción caduca: el bloqueo se
 * suelta y el trabajo seguiría sin protección. Conviene llamar a `assertHeld`
 * justo antes de cada efecto que no se pueda repetir.
 */
export function withAdvisoryLock<T>(
  key: string,
  work: (assertHeld: AssertLockHeld) => Promise<T>,
): Promise<T> {
  return lockClient().$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${String(LOCK_TIMEOUT_MS)}, true)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      return work(async () => {
        await tx.$queryRaw`SELECT 1`;
      });
    },
    { maxWait: MAX_WAIT_MS, timeout: TRANSACTION_TIMEOUT_MS },
  );
}
