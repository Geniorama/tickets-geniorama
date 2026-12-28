import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { signProxyToken } from "@/lib/web-review/token";
import { listReviewComments } from "@/actions/web-review.actions";
import { ReviewWorkspace } from "@/components/web-review/review-workspace";

export const metadata = { title: "Revisión web", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Enlace público de una revisión: lo abre quien no tiene cuenta. Lo protege la
 * llave larga de la dirección y que el equipo lo mantenga activo.
 */
export default async function RevisionPublicaPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (token.length < 20) notFound();

  const review = await prisma.webReview.findFirst({
    where: { shareToken: token, shareEnabled: true },
    select: { id: true, name: true, url: true, environment: true, status: true },
  });
  if (!review) notFound();

  const listed = await listReviewComments({ shareToken: token });

  return (
    <ReviewWorkspace
      review={{ ...review, shareEnabled: true, shareToken: null }}
      initialToken={signProxyToken(review.id)}
      initialComments={listed.ok ? listed.comments : []}
      reviewRef={{ shareToken: token }}
      mode="guest"
      currentUserId={null}
      canManage={false}
      canResolve={false}
    />
  );
}
