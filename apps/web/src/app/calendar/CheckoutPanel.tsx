'use client';

// Pokladna z rezervace: služba (+ zboží), sleva, spropitné, způsob platby → účtenka.

import { useEffect, useState } from 'react';
import {
  createPosSale,
  listPosProducts,
  type AdminBooking,
  type AdminEmployee,
  type PosPaymentMethod,
  type PosProduct,
} from '@/lib/api';

const METODY: Array<[PosPaymentMethod, string]> = [
  ['cash', 'Hotově'],
  ['card_manual', 'Kartou (terminál)'],
  ['qr_bank', 'QR platba / převod'],
  ['voucher', 'Dárkový poukaz'],
];

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;

export function CheckoutPanel({
  booking,
  serviceName,
  employees,
  onPaid,
}: {
  booking: AdminBooking;
  serviceName: string;
  employees: AdminEmployee[];
  onPaid: (receiptNumber: string) => void;
}) {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [extra, setExtra] = useState<Array<{ id: string; qty: number }>>([]);
  const [pick, setPick] = useState('');
  const [discount, setDiscount] = useState('');
  const [discountPct, setDiscountPct] = useState(false);
  const [tip, setTip] = useState('');
  const [method, setMethod] = useState<PosPaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listPosProducts()
      .then((p) => setProducts(p.filter((x) => x.isActive)))
      .catch(() => setProducts([]));
  }, []);

  const lines = [
    { name: serviceName, hellers: booking.pricePaidHellers },
    ...extra.map((e) => {
      const p = products.find((x) => x.id === e.id)!;
      return { name: `${p.name} × ${e.qty}`, hellers: p.priceHellers * e.qty };
    }),
  ];
  const subtotal = lines.reduce((s, l) => s + l.hellers, 0);
  const discountHellers = Math.min(
    subtotal,
    Math.round(
      discountPct ? (subtotal * (Number(discount) || 0)) / 100 : (Number(discount) || 0) * 100,
    ),
  );
  const tipHellers = Math.round((Number(tip) || 0) * 100);
  const total = subtotal - discountHellers;

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const sale = await createPosSale({
        paymentMethod: method,
        bookingId: booking.id,
        discountHellers,
        tipHellers,
        tipEmployeeId: tipHellers > 0 ? booking.employeeId : null,
        items: [
          {
            itemType: 'manual',
            name: serviceName,
            quantity: 1,
            unitPriceHellers: booking.pricePaidHellers,
          },
          ...extra.map((e) => ({ itemType: 'product' as const, refId: e.id, quantity: e.qty })),
        ],
      });
      onPaid(sale.receiptNumber);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Platba selhala');
    } finally {
      setBusy(false);
    }
  }

  const tipFor = employees.find((e) => e.id === booking.employeeId);
  return (
    <div
      className="border border-emerald-300 bg-emerald-50/50 rounded-lg p-4 space-y-3 text-sm"
      data-testid="checkout"
    >
      <h4 className="font-semibold">Zaplatit</h4>
      <ul className="space-y-1">
        {lines.map((l, i) => (
          <li key={i} className="flex justify-between">
            <span>{l.name}</span>
            <span>{kc(l.hellers)}</span>
          </li>
        ))}
      </ul>
      {products.length > 0 && (
        <div className="flex gap-2">
          <select
            aria-label="Přidat zboží"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            className="flex-1 border border-slate-300 rounded px-2 py-1"
          >
            <option value="">+ zboží…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({kc(p.priceHellers)})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!pick}
            onClick={() => {
              setExtra((x) =>
                x.some((e) => e.id === pick)
                  ? x.map((e) => (e.id === pick ? { ...e, qty: e.qty + 1 } : e))
                  : [...x, { id: pick, qty: 1 }],
              );
              setPick('');
            }}
            className="px-3 py-1 rounded border border-slate-300 disabled:opacity-40"
          >
            Přidat
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1">
          Sleva
          <input
            type="number"
            min="0"
            aria-label="Sleva"
            value={discount}
            onChange={(e) => setDiscount(e.target.value)}
            className="w-20 border border-slate-300 rounded px-2 py-1"
          />
        </label>
        <select
          aria-label="Jednotka slevy"
          value={discountPct ? '%' : 'Kč'}
          onChange={(e) => setDiscountPct(e.target.value === '%')}
          className="border border-slate-300 rounded px-2 py-1"
        >
          <option>Kč</option>
          <option>%</option>
        </select>
        <label className="inline-flex items-center gap-1 ml-3">
          Spropitné{tipFor ? ` (${tipFor.firstName})` : ''} Kč
          <input
            type="number"
            min="0"
            aria-label="Spropitné v Kč"
            value={tip}
            onChange={(e) => setTip(e.target.value)}
            className="w-20 border border-slate-300 rounded px-2 py-1"
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-3">
        {METODY.map(([m, label]) => (
          <label key={m} className="inline-flex items-center gap-1">
            <input
              type="radio"
              name="metoda"
              checked={method === m}
              onChange={() => setMethod(m)}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="flex justify-between font-semibold border-t border-emerald-200 pt-2">
        <span>
          K úhradě{discountHellers > 0 ? ` (sleva ${kc(discountHellers)})` : ''}
          {tipHellers > 0 ? ` + spropitné ${kc(tipHellers)}` : ''}
        </span>
        <span data-testid="checkout-total">{kc(total + tipHellers)}</span>
      </div>
      {error && <p className="text-red-700">{error}</p>}
      <button
        type="button"
        disabled={busy}
        onClick={pay}
        className="w-full px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
      >
        Zaplaceno — vystavit účtenku
      </button>
    </div>
  );
}
