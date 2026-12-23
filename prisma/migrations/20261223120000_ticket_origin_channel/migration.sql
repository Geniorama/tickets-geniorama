-- Canal de origen del ticket y datos crudos del remitente cuando entra por
-- correo o WhatsApp. Todo es aditivo: las filas existentes quedan en APP.
CREATE TYPE "TicketOriginChannel" AS ENUM ('APP', 'EMAIL', 'WHATSAPP');

ALTER TABLE "tickets" ADD COLUMN "origin_channel" "TicketOriginChannel" NOT NULL DEFAULT 'APP';
ALTER TABLE "tickets" ADD COLUMN "inbound_name" TEXT;
ALTER TABLE "tickets" ADD COLUMN "inbound_email" TEXT;
ALTER TABLE "tickets" ADD COLUMN "inbound_phone" TEXT;
ALTER TABLE "tickets" ADD COLUMN "external_ref" TEXT;

CREATE UNIQUE INDEX "tickets_external_ref_key" ON "tickets"("external_ref");
CREATE INDEX "tickets_origin_channel_idx" ON "tickets"("origin_channel");
