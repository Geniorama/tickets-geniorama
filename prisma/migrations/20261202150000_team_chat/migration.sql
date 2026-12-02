-- Chat del equipo (general y por proyecto). Aditiva: solo crea tablas.

-- CreateTable
CREATE TABLE "team_messages" (
    "id" TEXT NOT NULL,
    "project_id" TEXT,
    "channel_id" TEXT,
    "author_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "is_system" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "team_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_chat_reads" (
    "user_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "last_read_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_chat_reads_pkey" PRIMARY KEY ("user_id","channel")
);

-- CreateTable
CREATE TABLE "team_chat_settings" (
    "channel" TEXT NOT NULL,
    "task_status" BOOLEAN NOT NULL DEFAULT false,
    "ticket_status" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "team_chat_settings_pkey" PRIMARY KEY ("channel")
);

-- CreateTable
CREATE TABLE "team_channels" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "project_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_channel_members" (
    "channel_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_channel_members_pkey" PRIMARY KEY ("channel_id","user_id")
);

-- CreateIndex
CREATE INDEX "team_messages_channel_id_created_at_idx" ON "team_messages"("channel_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "team_channels_project_id_key" ON "team_channels"("project_id");

-- AddForeignKey
ALTER TABLE "team_channels" ADD CONSTRAINT "team_channels_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "team_channel_members_user_id_idx" ON "team_channel_members"("user_id");

-- AddForeignKey
ALTER TABLE "team_messages" ADD CONSTRAINT "team_messages_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "team_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_channel_members" ADD CONSTRAINT "team_channel_members_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "team_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_channel_members" ADD CONSTRAINT "team_channel_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "team_messages_project_id_created_at_idx" ON "team_messages"("project_id", "created_at");

-- AddForeignKey
ALTER TABLE "team_messages" ADD CONSTRAINT "team_messages_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_messages" ADD CONSTRAINT "team_messages_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_chat_reads" ADD CONSTRAINT "team_chat_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

