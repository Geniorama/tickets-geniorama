-- Archivos adjuntos en el chat del equipo. Aditiva: solo crea una tabla.

-- CreateTable
CREATE TABLE "team_message_attachments" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "team_message_attachments_message_id_idx" ON "team_message_attachments"("message_id");

-- AddForeignKey
ALTER TABLE "team_message_attachments" ADD CONSTRAINT "team_message_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "team_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
