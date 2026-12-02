-- Aceptación de la política de privacidad para recibir mensajes por WhatsApp.
-- Aditiva: quien ya tenía número queda sin aceptación registrada.

ALTER TABLE "users" ADD COLUMN "whatsapp_consent_at" TIMESTAMP(3),
ADD COLUMN "whatsapp_consent_version" TEXT;
