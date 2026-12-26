import { describe, it, expect } from 'vitest';
import { renderEmailHtml } from '../src/lib/email-templates.js';

describe('renderEmailHtml', () => {
  it('renders clean HTML with details, image preview, pdf preview, and escapes untrusted input', () => {
    const html = renderEmailHtml({
      companyName: 'Arqisya Map',
      badge: { label: 'Invoice Terbit', tone: 'brand' },
      title: 'Invoice INV-001 <script>alert(1)</script>',
      greeting: 'Halo Budi,',
      paragraphs: ['Invoice resmi terlampir.'],
      details: [{ label: 'Total', value: 'Rp 1.500.000' }],
      previews: [
        {
          kind: 'image',
          label: 'Bukti Transfer',
          url: 'https://res.cloudinary.com/demo/proof.jpg',
        },
        {
          kind: 'pdf',
          label: 'INV-001.pdf',
          url: 'http://localhost:3000/client/orders/1',
        },
      ],
      cta: {
        label: 'Buka Dashboard Client',
        url: 'http://localhost:3000/client/orders/1',
      },
    });

    expect(html).toContain('Arqisya Map');
    expect(html).toContain('Invoice Terbit');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<img src="https://res.cloudinary.com/demo/proof.jpg"');
    expect(html).toContain('INV-001.pdf');
    expect(html).toContain('Rp 1.500.000');
  });
});
