-- Reacciones en el chat del equipo. Aditiva: solo crea una tabla (reutiliza "ReactionType").

-- CreateTable
CREATE TABLE "team_message_reactions" (
    "message_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "ReactionType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_message_reactions_pkey" PRIMARY KEY ("message_id","user_id")
);

-- CreateIndex
CREATE INDEX "team_message_reactions_user_id_idx" ON "team_message_reactions"("user_id");

-- AddForeignKey
ALTER TABLE "team_message_reactions" ADD CONSTRAINT "team_message_reactions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "team_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_message_reactions" ADD CONSTRAINT "team_message_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
