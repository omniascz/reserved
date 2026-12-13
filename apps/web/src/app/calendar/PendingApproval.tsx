'use client';

// Rezervace čekající na ruční schválení salonem + kdo ji objednal (rodina,
// skupina). Schválení pošle klientovi potvrzení; zamítnutí rezervaci zruší.

import { useState } from 'react';
import { approveBooking, type AdminBooking } from '@/lib/api';

const RELATION: Record<string, string> = {
  child: 'dítě',
  partner: 'partner/ka',
  parent: 'rodič',
  friend: 'kamarád/ka',
  other: 'jiný vztah',
};

export function PendingApproval({
  booking,
  onApproved,
  onDecline,
}: {
  booking: AdminBooking;
  onApproved: () => void;
  onDecline: (reason: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const meta = (booking.metadata ?? {}) as {
    bookedBy?: { name: string; relation: string };
    group?: { size: number; organizerName: string };
  };
  return (
    <>
      {meta.bookedBy && (
        <p className="text-sm mt-2" data-testid="booked-by">
          Objednal(a): <b>{meta.bookedBy.name}</b> ({RELATION[meta.bookedBy.relation] ?? 'člen'})
        </p>
      )}
      {meta.group && (
        <p className="text-sm mt-2" data-testid="group-info">
          Skupina {meta.group.size} osob, objednavatel {meta.group.organizerName}
        </p>
      )}
      {booking.status === 'pending' && (
        <div
          className="mt-3 p-3 rounded border border-amber-300 bg-amber-50 text-sm space-y-2"
          data-testid="pending-approval"
        >
          <p className="font-semibold">Rezervace čeká na vaše schválení.</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="px-3 py-1.5 rounded bg-emerald-600 text-white font-semibold"
              onClick={async () => {
                setError(null);
                try {
                  await approveBooking(booking.id);
                  onApproved();
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Schválení se nepovedlo.');
                }
              }}
            >
              Schválit
            </button>
            <button
              type="button"
              className="px-3 py-1.5 rounded border border-red-300 text-red-700"
              onClick={() => onDecline('Salon termín nemohl potvrdit.')}
            >
              Zamítnout
            </button>
          </div>
          {error && <p className="text-red-700">{error}</p>}
        </div>
      )}
    </>
  );
}
