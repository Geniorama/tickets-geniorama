import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getRequiredSession } from "@/lib/auth-helpers";
import { canManageReviews, canViewReview } from "@/lib/web-review/access";
import { signProxyToken } from "@/lib/web-review/token";
import { listReviewComments } from "@/actions/web-review.actions";
import { ReviewWorkspace } from "@/components/web-review/review-workspace";

export const metadata = { title: "Revisión web" };

export default async function RevisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getRequiredSession();

  const review = await prisma.webReview.findUnique({
    where: { id },
    select: {
      id: true, name: true, url: true, environment: true, status: true, shareEnabled: true, shareToken: true,
      companyId: true, projectId: true,
    },
  });
  if (!review || !(await canViewReview(session.user, review))) notFound();

  const [canManage, listed] = await Promise.all([
    canManageReviews(session.user),
    listReviewComments({ reviewId: id }),
  ]);

  return (
    <ReviewWorkspace
      review={{
        id: review.id, name: review.name, url: review.url, environment: review.environment,
        status: review.status, shareEnabled: review.shareEnabled,
        // El token del enlace público solo lo ve quien puede gestionarlo.
        shareToken: canManage ? review.shareToken : null,
      }}
      initialToken={signProxyToken(review.id)}
      initialComments={listed.ok ? listed.comments : []}
      reviewRef={{ reviewId: review.id }}
      mode="member"
      currentUserId={session.user.id}
      canManage={canManage}
      canResolve
    />
  );
}
