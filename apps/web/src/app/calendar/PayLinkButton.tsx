'use client';

// Odkaz k zaplacení: pošle klientovi e-mailem / SMS platební odkaz na zbývající částku.

import { useState } from 'react';
import { sendPayLink, type AdminBooking } from '@/lib/api';

export function PayLinkButton({ booking }: { booking: AdminBooking }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const channels: Array<'email' | 'sms'> = [
    ...(booking.customerEmail ? (['email'] as const) : []),
    ...(booking.customerPhone ? (['sms'] as const) : []),
  ];
  if (channels.length === 0 || booking.status === 'cancelled') return null;
  return (
    <div className="mt-3 text-sm" data-testid="pay-link">
      <button
        type="button"
        disabled={busy}
        className="px-3 py-1.5 rounded border border-brand-600 text-brand-700 font-semibold disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          try {
            const r = await sendPayLink(booking.id, channels);
            setMsg(
              `Odkaz na ${(r.amountHellers / 100).toLocaleString('cs-CZ')} Kč odeslán (${r.sentTo
                .map((c) => (c === 'email' ? 'e-mail' : 'SMS'))
                .join(' + ')}).`,
            );
          } catch (e) {
            setMsg(e instanceof Error ? e.message : 'Odkaz se nepodařilo poslat.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Poslat odkaz k zaplacení
      </button>
      {msg && <p className="mt-1">{msg}</p>}
    </div>
  );
}
