import { SendMailClient } from "zeptomail";
import { escapeHtml } from "@/lib/html";

const client = new SendMailClient({
  url: "api.zeptomail.com/",
  token: process.env.ZEPTOMAIL_TOKEN!,
});

const FROM = {
  address: process.env.ZEPTOMAIL_FROM!,
  name: "Geniorama Tickets",
};

interface Recipient {
  name: string;
  email: string;
}

export async function sendInvitationEmail(to: Recipient, setPasswordUrl: string) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: "Bienvenido a Geniorama Tickets — Activa tu cuenta",
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>Se ha creado una cuenta para ti en el sistema de tickets de Geniorama.</p>
          <p>Haz clic en el botón para establecer tu contraseña y activar tu cuenta. El enlace es válido por <strong>48 horas</strong>.</p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${setPasswordUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Activar mi cuenta
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            Si no esperabas este correo, puedes ignorarlo.<br>
            O copia este enlace en tu navegador:<br>
            <a href="${setPasswordUrl}" style="color: #4f46e5; word-break: break-all;">${setPasswordUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

export function buildInboundTicketConfirmationHtml(
  to: Recipient,
  ticket: { code: string; title: string; url: string | null; channelLabel: string },
): string {
  const name = escapeHtml(to.name);
  const channelLabel = escapeHtml(ticket.channelLabel);
  const code = escapeHtml(ticket.code);
  const title = escapeHtml(ticket.title);
  const url = ticket.url ? escapeHtml(ticket.url) : null;
  const linkBlock = url
    ? `
          <div style="text-align: center; margin: 32px 0;">
            <a href="${url}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver ticket
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            El equipo lo revisará y te avisará cuando esté en atención.<br>
            <a href="${url}" style="color: #4f46e5; word-break: break-all;">${url}</a>
          </p>`
    : `
          <p style="color: #6b7280; font-size: 13px;">
            El equipo lo revisará y te contactará. Conserva el código ${code} por si necesitas mencionarlo.
          </p>`;

  return `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${name}</strong>,</p>
          <p>Recibimos tu mensaje por <strong>${channelLabel}</strong> y abrimos un ticket de soporte.</p>
          <p style="background: #f5f3ff; border-left: 4px solid #4f46e5; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${code}</strong><br>
            ${title}
          </p>${linkBlock}
        </div>
      </div>
    `;
}

export async function sendInboundTicketConfirmationEmail(
  to: Recipient,
  ticket: { code: string; title: string; url: string | null; channelLabel: string },
) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `Recibimos tu solicitud — ${ticket.code}`,
    htmlbody: buildInboundTicketConfirmationHtml(to, ticket),
  });
}

export async function sendTicketAssignedEmail(to: Recipient, ticketTitle: string, ticketUrl: string) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `Tu ticket está en proceso — ${ticketTitle}`,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>Tu ticket ha sido asignado a un miembro de nuestro equipo y está en proceso de atención.</p>
          <p style="background: #f5f3ff; border-left: 4px solid #4f46e5; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${ticketTitle}</strong>
          </p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${ticketUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver ticket
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            Puedes hacer seguimiento del avance desde el portal.<br>
            <a href="${ticketUrl}" style="color: #4f46e5; word-break: break-all;">${ticketUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

export async function sendTicketClosedEmail(to: Recipient, ticketTitle: string, ticketUrl: string) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `Ticket cerrado — ${ticketTitle}`,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>Tu ticket ha sido marcado como <strong>cerrado</strong>. Si tienes dudas sobre la resolución, puedes escribir un comentario desde el portal.</p>
          <p style="background: #f0fdf4; border-left: 4px solid #16a34a; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${ticketTitle}</strong>
          </p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${ticketUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver ticket
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            <a href="${ticketUrl}" style="color: #4f46e5; word-break: break-all;">${ticketUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

export async function sendMonthlyReportEmail(
  to: Recipient,
  monthLabel: string,
  reportsUrl: string
) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `Tu informe de ${monthLabel} ya está disponible`,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>Publicamos tu informe de <strong>${monthLabel}</strong>. Puedes descargarlo desde la sección Informes del portal.</p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${reportsUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver mi informe
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            Si el botón no funciona, copia este enlace en tu navegador:<br>
            <a href="${reportsUrl}" style="color: #4f46e5; word-break: break-all;">${reportsUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

export async function sendTicketStatusChangedEmail(
  to: Recipient,
  ticketTitle: string,
  statusLabel: string,
  ticketUrl: string
) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `Tu ticket cambió de estado — ${ticketTitle}`,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>El estado de tu ticket ha sido actualizado.</p>
          <p style="background: #f5f3ff; border-left: 4px solid #4f46e5; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${ticketTitle}</strong><br>
            <span style="color: #6b7280; font-size: 13px;">Nuevo estado:</span>
            <span style="display: inline-block; background: #4f46e5; color: #ffffff; padding: 2px 10px; border-radius: 999px; font-size: 13px; font-weight: bold; margin-left: 4px;">${statusLabel}</span>
          </p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${ticketUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver ticket
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            Puedes hacer seguimiento del avance desde el portal.<br>
            <a href="${ticketUrl}" style="color: #4f46e5; word-break: break-all;">${ticketUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

export async function sendMentionEmail(
  to: Recipient,
  mentionedBy: string,
  contextLabel: string,
  contextTitle: string,
  url: string
): Promise<{ request_id?: string } | undefined> {
  const response = await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: `${mentionedBy} te mencionó en ${contextLabel}`,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p><strong>${mentionedBy}</strong> te mencionó en un comentario.</p>
          <p style="background: #f5f3ff; border-left: 4px solid #4f46e5; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${contextTitle}</strong>
          </p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${url}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver comentario
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            <a href="${url}" style="color: #4f46e5; word-break: break-all;">${url}</a>
          </p>
        </div>
      </div>
    `,
  });
  return response as { request_id?: string } | undefined;
}

export async function sendPasswordResetEmail(to: Recipient, resetUrl: string) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: "Restablecer contraseña — Geniorama Tickets",
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${to.name}</strong>,</p>
          <p>Recibimos una solicitud para restablecer la contraseña de tu cuenta.</p>
          <p>Haz clic en el botón para establecer una nueva contraseña. El enlace es válido por <strong>48 horas</strong>.</p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${resetUrl}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Establecer nueva contraseña
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            Si no solicitaste esto, puedes ignorarlo.<br>
            O copia este enlace:<br>
            <a href="${resetUrl}" style="color: #4f46e5; word-break: break-all;">${resetUrl}</a>
          </p>
        </div>
      </div>
    `,
  });
}

/**
 * El recordatorio de cobro.
 *
 * Sale desde administración y no desde el `noreply` del resto de la app: esto
 * lo recibe un cliente al que se le está pidiendo dinero, y el mensaje invita a
 * responder. Un remitente que no lee a nadie convierte esa invitación en una
 * mentira. Por lo mismo lleva `Reply-To`: la respuesta llega a una persona.
 *
 * El cuerpo lo escribe quien redacta la regla, así que aquí solo se enmarca.
 * Sin botones ni enlaces: no hay adónde mandar a un cliente —Facturación no es
 * suya— y un correo sobre dinero se lee mejor pareciéndose a uno escrito a
 * mano que a una notificación del sistema.
 */
const FACTURACION_FROM = {
  address: process.env.ZEPTOMAIL_FROM_BILLING ?? "administrativo@geniorama.co",
  name: "Geniorama",
};

export async function sendBillingReminderEmail(
  destinatarios: { name: string; emails: string[] },
  mensaje: { asunto: string; cuerpo: string },
) {
  await client.sendMail({
    from: FACTURACION_FROM,
    // Todos en el «para» y no en copia oculta: son los buzones de facturación
    // de la misma empresa y deben verse entre ellos, como en cualquier hilo
    // que ya tuvieran sobre esa factura.
    to: destinatarios.emails.map((address) => ({
      email_address: { address, name: destinatarios.name },
    })),
    reply_to: [{ address: FACTURACION_FROM.address, name: FACTURACION_FROM.name }],
    subject: mensaje.asunto,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-radius: 8px;">
          <p style="margin: 0; font-size: 15px; line-height: 1.6;">${mensaje.cuerpo}</p>
        </div>
        <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 16px;">
          Geniorama
        </p>
      </div>
    `,
  });
}

const escapar = escapeHtml;

/**
 * Aviso interno de Facturación (cobro nuevo, cambio de estado, abono). Va a
 * quien lleva el módulo, no al cliente, así que sí lleva botón a la ficha.
 */
export async function sendBillingNoticeEmail(
  to: Recipient,
  aviso: { subject: string; headline: string; concept: string; company: string; detail: string; url: string },
) {
  await client.sendMail({
    from: FROM,
    to: [{ email_address: { address: to.email, name: to.name } }],
    subject: aviso.subject,
    htmlbody: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <div style="background: #4f46e5; padding: 24px 32px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; color: #ffffff; font-size: 20px;">Geniorama Tickets</h1>
        </div>
        <div style="background: #ffffff; padding: 32px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="margin-top: 0;">Hola <strong>${escapar(to.name)}</strong>,</p>
          <p>${escapar(aviso.headline)}</p>
          <p style="background: #f5f3ff; border-left: 4px solid #4f46e5; padding: 12px 16px; border-radius: 0 6px 6px 0; margin: 24px 0;">
            <strong>${escapar(aviso.concept)}</strong><br>
            ${escapar(aviso.company)}<br>
            ${escapar(aviso.detail)}
          </p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${aviso.url}"
               style="background: #4f46e5; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 15px;">
              Ver cobro
            </a>
          </div>
          <p style="color: #6b7280; font-size: 13px;">
            <a href="${aviso.url}" style="color: #4f46e5; word-break: break-all;">${aviso.url}</a>
          </p>
        </div>
      </div>
    `,
  });
}
