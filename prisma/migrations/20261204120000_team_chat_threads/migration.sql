-- Hilos en el chat del equipo. Aditiva: una columna opcional, su índice y su clave.

-- AlterTable
ALTER TABLE "team_messages" ADD COLUMN "parent_id" TEXT;

-- CreateIndex
CREATE INDEX "team_messages_parent_id_created_at_idx" ON "team_messages"("parent_id", "created_at");

-- AddForeignKey
ALTER TABLE "team_messages" ADD CONSTRAINT "team_messages_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "team_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
