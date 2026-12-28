import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getRequiredSession } from "@/lib/auth-helpers";
import { canManageReviews, canViewReview } from "@/lib/web-review/access";
import { loadReviewFormOptions } from "@/lib/web-review/form-options";
import { ReviewForm } from "@/components/web-review/review-form";

export const metadata = { title: "Editar revisión web" };

export default async function EditarRevisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getRequiredSession();
  if (!(await canManageReviews(session.user))) redirect("/revisiones");

  const review = await prisma.webReview.findUnique({
    where: { id },
    select: { id: true, name: true, url: true, environment: true, companyId: true, projectId: true, siteId: true },
  });
  if (!review || !(await canViewReview(session.user, review))) notFound();
  const options = await loadReviewFormOptions(session.user);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">Editar revisión web</h1>
      <ReviewForm {...options} review={review} />
    </div>
  );
}
