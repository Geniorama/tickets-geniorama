/** Tipos compartidos entre servidor y cliente de la revisión web. */

export type ReviewComment = {
  id: string;
  parentId: string | null;
  pagePath: string;
  selector: string | null;
  offsetX: number | null;
  offsetY: number | null;
  docX: number | null;
  docY: number | null;
  body: string;
  authorId: string | null;
  status: "OPEN" | "RESOLVED";
  authorName: string;
  /** true si lo dejó un invitado del enlace público. */
  isGuest: boolean;
  /** true si lo escribió el equipo (no un cliente ni un invitado). */
  isTeam: boolean;
  createdAt: string;
};

/** Cómo se identifica quien actúa: sesión (`reviewId`) o enlace público. */
export type ReviewRef = { reviewId: string; shareToken?: undefined } | { shareToken: string; reviewId?: undefined };

export type NewAnchor = {
  pagePath: string;
  selector: string | null;
  offsetX: number | null;
  offsetY: number | null;
  docX: number | null;
  docY: number | null;
  viewportWidth: number | null;
};
