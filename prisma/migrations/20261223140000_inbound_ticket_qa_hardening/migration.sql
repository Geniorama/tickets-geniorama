-- Endurecimiento de tickets inbound (QA de AG·P-7).
-- Todo es aditivo: columnas nullable, relleno de filas ya creadas e índice
-- único parcial. Los borradores de la app siguen con number = 0 y no entran
-- en el índice, porque varios pueden compartir prefijo antes de publicarse.

ALTER TABLE "tickets" ADD COLUMN "inbound_ready_at" TIMESTAMP(3);
ALTER TABLE "tickets" ADD COLUMN "inbound_confirmation_sent_at" TIMESTAMP(3);

-- Los tickets que ya nacieron por correo o WhatsApp se dan por cerrados: un
-- reintento de n8n no debe volver a subir adjuntos ni reenviar el correo.
UPDATE "tickets"
SET "inbound_ready_at" = "created_at"
WHERE "origin_channel" IN ('EMAIL', 'WHATSAPP')
  AND "inbound_ready_at" IS NULL;

-- Prefijo de canal en referencias ya guardadas, para no chocar con el mismo
-- id si un día llega por el otro webhook. Las búsquedas siguen aceptando el
-- valor legado sin prefijo.
UPDATE "tickets"
SET "external_ref" = "origin_channel"::text || ':' || "external_ref"
WHERE "external_ref" IS NOT NULL
  AND "origin_channel" IN ('EMAIL', 'WHATSAPP')
  AND "external_ref" NOT LIKE 'EMAIL:%'
  AND "external_ref" NOT LIKE 'WHATSAPP:%';

-- El consecutivo (prefijo, número) no puede repetirse entre tickets ya
-- numerados. Si producción tuviera duplicados, el despliegue se detiene aquí
-- en vez de crear un índice que la base no puede cumplir.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "tickets"
    WHERE "number" <> 0
    GROUP BY "prefix", "number"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'No se puede crear tickets_prefix_number_nonzero_key: hay códigos de ticket duplicados';
  END IF;
END $$;

CREATE UNIQUE INDEX "tickets_prefix_number_nonzero_key"
  ON "tickets" ("prefix", "number")
  WHERE "number" <> 0;
