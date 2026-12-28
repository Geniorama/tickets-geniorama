-- Revisión web (tipo Markup.io). Todo es aditivo: no toca tablas existentes.
CREATE TYPE "WebReviewEnv" AS ENUM ('TEST', 'PRODUCTION');
CREATE TYPE "WebReviewStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "WebReviewCommentStatus" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "web_reviews" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "environment" "WebReviewEnv" NOT NULL DEFAULT 'TEST',
    "status" "WebReviewStatus" NOT NULL DEFAULT 'OPEN',
    "share_token" TEXT,
    "share_enabled" BOOLEAN NOT NULL DEFAULT false,
    "company_id" TEXT,
    "project_id" TEXT,
    "site_id" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "web_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "web_review_comments" (
    "id" TEXT NOT NULL,
    "review_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "page_path" TEXT NOT NULL,
    "selector" TEXT,
    "offset_x" DOUBLE PRECISION,
    "offset_y" DOUBLE PRECISION,
    "doc_x" DOUBLE PRECISION,
    "doc_y" DOUBLE PRECISION,
    "viewport_width" INTEGER,
    "body" TEXT NOT NULL,
    "status" "WebReviewCommentStatus" NOT NULL DEFAULT 'OPEN',
    "author_id" TEXT,
    "guest_name" TEXT,
    "guest_email" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),
    CONSTRAINT "web_review_comments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "web_reviews_share_token_key" ON "web_reviews"("share_token");
CREATE INDEX "web_reviews_company_id_idx" ON "web_reviews"("company_id");
CREATE INDEX "web_reviews_project_id_idx" ON "web_reviews"("project_id");
CREATE INDEX "web_review_comments_review_id_page_path_idx" ON "web_review_comments"("review_id", "page_path");
CREATE INDEX "web_review_comments_parent_id_idx" ON "web_review_comments"("parent_id");

ALTER TABLE "web_reviews" ADD CONSTRAINT "web_reviews_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "web_reviews" ADD CONSTRAINT "web_reviews_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "web_reviews" ADD CONSTRAINT "web_reviews_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "web_reviews" ADD CONSTRAINT "web_reviews_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "web_review_comments" ADD CONSTRAINT "web_review_comments_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "web_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "web_review_comments" ADD CONSTRAINT "web_review_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "web_review_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "web_review_comments" ADD CONSTRAINT "web_review_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
