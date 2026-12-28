import { redirect } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { canManageReviews } from "@/lib/web-review/access";
import { loadReviewFormOptions } from "@/lib/web-review/form-options";
import { ReviewForm } from "@/components/web-review/review-form";

export const metadata = { title: "Nueva revisión web" };

export default async function NuevaRevisionPage() {
  const session = await getRequiredSession();
  if (!(await canManageReviews(session.user))) redirect("/revisiones");
  const options = await loadReviewFormOptions(session.user);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Nueva revisión web</h1>
        <p className="text-sm text-gray-500 mt-1">Indica la URL de pruebas o producción que se va a revisar.</p>
      </div>
      <ReviewForm {...options} />
    </div>
  );
}
