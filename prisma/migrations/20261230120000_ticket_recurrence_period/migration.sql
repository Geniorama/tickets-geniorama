-- Una instancia por periodo en los tickets recurrentes (AG·P-12).
--
-- Todo es aditivo: dos columnas nullable y un índice único sobre ellas. No se
-- toca ninguna fila: los tickets que ya existen quedan con las dos en nulo, y
-- como los nulos no chocan entre sí, los duplicados históricos no impiden crear
-- el índice. Rellenar la clave obligaría a elegir cuál de cada pareja es «el
-- bueno», y eso lo decide una persona (scripts/duplicados-recurrentes.ts).
--
-- Compatible con la versión anterior mientras termina el despliegue: lo que
-- ella cree va sin origen, y la nueva cuenta esos tickets por su fecha.

CREATE TYPE "TicketRecurrenceOrigin" AS ENUM ('AUTOMATICA', 'MANUAL');

ALTER TABLE "tickets" ADD COLUMN "recurrence_period" TEXT;
ALTER TABLE "tickets" ADD COLUMN "recurrence_origin" "TicketRecurrenceOrigin";

CREATE UNIQUE INDEX "tickets_recurring_template_id_recurrence_period_key"
  ON "tickets" ("recurring_template_id", "recurrence_period");

-- Solo informa, y solo conteos. Va como WARNING porque Prisma no enseña los
-- avisos en su salida: así queda al menos en el log de Postgres. El detalle lo
-- da el script. El periodo es aproximado: día en Bogotá y frecuencia actual.
DO $$
DECLARE
  grupos INTEGER;
  sobrantes INTEGER;
BEGIN
  SELECT COUNT(*), COALESCE(SUM(n - 1), 0) INTO grupos, sobrantes
  FROM (
    SELECT COUNT(*) AS n
    FROM "tickets" t
    JOIN "recurring_ticket_templates" r ON r."id" = t."recurring_template_id"
    GROUP BY t."recurring_template_id", date_trunc(
      CASE r."frequency" WHEN 'DIARIA' THEN 'day' WHEN 'SEMANAL' THEN 'week' ELSE 'month' END,
      t."created_at" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Bogota'
    )
    HAVING COUNT(*) > 1
  ) d;

  IF grupos > 0 THEN
    RAISE WARNING 'AG-P-12: % periodos con mas de un ticket recurrente (% tickets de mas). No se modifico ninguno.', grupos, sobrantes;
  END IF;
END $$;
