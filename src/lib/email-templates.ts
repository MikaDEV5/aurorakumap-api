export type EmailBadgeTone = 'brand' | 'success' | 'warning' | 'danger' | 'neutral';

export type EmailDetailRow = {
  label: string;
  value: string;
};

export type EmailAttachmentPreview = {
  label: string;
  url: string;
  kind: 'image' | 'pdf';
};

export type EmailTemplateInput = {
  companyName: string;
  title: string;
  greeting?: string;
  paragraphs: string[];
  badge?: {
    label: string;
    tone: EmailBadgeTone;
  };
  details?: EmailDetailRow[];
  previews?: EmailAttachmentPreview[];
  cta?: {
    label: string;
    url: string;
  };
  footerNote?: string;
};

const BADGE_STYLES: Record<EmailBadgeTone, { bg: string; color: string; border: string }> = {
  brand: { bg: '#EDF5F3', color: '#115349', border: '#AACFC6' },
  success: { bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0' },
  warning: { bg: '#FFFBEB', color: '#92400E', border: '#FDE68A' },
  danger: { bg: '#FFF1F2', color: '#9F1239', border: '#FECDD3' },
  neutral: { bg: '#F7F5F0', color: '#373D3B', border: '#DDD6C9' },
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderEmailHtml(input: EmailTemplateInput): string {
  const badgeHtml = input.badge
    ? (() => {
        const s = BADGE_STYLES[input.badge.tone];
        return `<span style="display:inline-block;padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;letter-spacing:0.02em;background:${s.bg};color:${s.color};border:1px solid ${s.border};">${escapeHtml(input.badge.label)}</span>`;
      })()
    : '';

  const paragraphsHtml = input.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#373D3B;">${escapeHtml(p)}</p>`,
    )
    .join('');

  const detailsHtml =
    input.details && input.details.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0;background:#F7F5F0;border:1px solid #ECE8DF;border-radius:10px;border-collapse:separate;">
          ${input.details
            .map(
              (row, idx) => `<tr>
                <td style="padding:10px 14px;font-size:12px;color:#5D6663;border-top:${idx === 0 ? 'none' : '1px solid #ECE8DF'};width:40%;">${escapeHtml(row.label)}</td>
                <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#181B1A;border-top:${idx === 0 ? 'none' : '1px solid #ECE8DF'};text-align:right;">${escapeHtml(row.value)}</td>
              </tr>`,
            )
            .join('')}
        </table>`
      : '';

  const previewsHtml =
    input.previews && input.previews.length > 0
      ? `<div style="margin:20px 0;">
          <p style="margin:0 0 10px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#5D6663;">Lampiran &amp; Preview</p>
          ${input.previews
            .map((preview) => {
              if (preview.kind === 'image') {
                return `<div style="margin-bottom:12px;border:1px solid #DDD6C9;border-radius:10px;overflow:hidden;background:#FFFFFF;">
                  <a href="${escapeHtml(preview.url)}" target="_blank" rel="noreferrer" style="display:block;text-decoration:none;">
                    <img src="${escapeHtml(preview.url)}" alt="${escapeHtml(preview.label)}" style="display:block;width:100%;max-height:260px;object-fit:cover;border:0;" />
                  </a>
                  <div style="padding:8px 12px;background:#FCFBF8;border-top:1px solid #ECE8DF;font-size:12px;color:#373D3B;">
                    <strong>${escapeHtml(preview.label)}</strong> &middot; <a href="${escapeHtml(preview.url)}" target="_blank" rel="noreferrer" style="color:#115349;font-weight:600;text-decoration:underline;">Buka ukuran penuh</a>
                  </div>
                </div>`;
              }
              return `<div style="margin-bottom:10px;padding:12px 14px;border:1px solid #AACFC6;border-radius:10px;background:#EDF5F3;">
                <p style="margin:0;font-size:13px;font-weight:600;color:#0D4039;">PDF: ${escapeHtml(preview.label)}</p>
                <p style="margin:4px 0 0 0;font-size:12px;color:#373D3B;">
                  File PDF terlampir pada email ini &middot; <a href="${escapeHtml(preview.url)}" target="_blank" rel="noreferrer" style="color:#115349;font-weight:600;text-decoration:underline;">Unduh / Preview PDF</a>
                </p>
              </div>`;
            })
            .join('')}
        </div>`
      : '';

  const ctaHtml = input.cta
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 8px 0;">
        <tr>
          <td style="border-radius:8px;background:#115349;">
            <a href="${escapeHtml(input.cta.url)}" target="_blank" rel="noreferrer" style="display:inline-block;padding:12px 22px;font-size:13px;font-weight:700;color:#FCFBF8;text-decoration:none;border-radius:8px;">
              ${escapeHtml(input.cta.label)}
            </a>
          </td>
        </tr>
      </table>`
    : '';

  const footerNote =
    input.footerNote ??
    `Email ini dikirim otomatis oleh sistem ${input.companyName}. Mohon jangan membalas langsung jika tidak diperlukan.`;

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background:#F7F5F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#181B1A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F7F5F0;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FCFBF8;border:1px solid #DDD6C9;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background:#115349;padding:22px 28px;">
              <p style="margin:0;font-size:16px;font-weight:800;letter-spacing:-0.01em;color:#FCFBF8;">${escapeHtml(input.companyName)}</p>
              <p style="margin:4px 0 0 0;font-size:12px;color:#D4E7E2;">Sistem Manajemen Pesanan &amp; Produksi Map</p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${badgeHtml ? `<div style="margin-bottom:12px;">${badgeHtml}</div>` : ''}
              <h1 style="margin:0 0 16px 0;font-size:20px;font-weight:700;line-height:1.3;color:#181B1A;">${escapeHtml(input.title)}</h1>
              ${input.greeting ? `<p style="margin:0 0 12px 0;font-size:14px;font-weight:600;color:#181B1A;">${escapeHtml(input.greeting)}</p>` : ''}
              ${paragraphsHtml}
              ${detailsHtml}
              ${previewsHtml}
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background:#F7F5F0;border-top:1px solid #ECE8DF;">
              <p style="margin:0;font-size:11px;line-height:1.5;color:#5D6663;">${escapeHtml(footerNote)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
