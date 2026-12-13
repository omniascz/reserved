'use client';

// Pokladna: prodej zboží (vosky, šampony…) a ručních položek, přehled tržby
// za zvolený den a správa zboží se skladem.

import { CashClosure } from './CashClosure';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  createPosProduct,
  createPosSale,
  deletePosProduct,
  getAccessToken,
  getPosReport,
  listPosProducts,
  listPosSales,
  updatePosProduct,
  type PosPaymentMethod,
  type PosProduct,
  type PosSale,
  type PosSaleItemInput,
} from '@/lib/api';

const METHOD_LABEL: Record<PosPaymentMethod, string> = {
  cash: 'Hotově',
  card_manual: 'Kartou (terminál)',
  voucher: 'Poukazem',
  qr_bank: 'QR platba / převod',
};

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;
const input = 'px-3 py-2 border border-slate-300 rounded-lg';
const btn = 'bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 rounded font-medium';
const card = 'bg-white rounded-xl shadow-sm border border-slate-200 p-4 mb-6';

interface CartLine {
  key: string;
  name: string;
  unitPriceHellers: number;
  quantity: number;
  item: PosSaleItemInput;
}

function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function PosPage() {
  const router = useRouter();
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [sales, setSales] = useState<PosSale[]>([]);
  const [report, setReport] = useState<Awaited<ReturnType<typeof getPosReport>> | null>(null);
  const [day, setDay] = useState(localDate());
  const [cart, setCart] = useState<CartLine[]>([]);
  const [method, setMethod] = useState<PosPaymentMethod>('cash');
  const [manual, setManual] = useState({ name: '', price: 0 });
  const [productForm, setProductForm] = useState({ name: '', price: 0, stock: 0, vatRate: 21 });
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    // Den v místním čase prohlížeče = den provozovny.
    const from = new Date(`${day}T00:00:00`).toISOString();
    const to = new Date(`${day}T23:59:59.999`).toISOString();
    try {
      const [p, s, r] = await Promise.all([
        listPosProducts(),
        listPosSales({ from, to }),
        getPosReport(from, to),
      ]);
      setProducts(p);
      setSales(s);
      setReport(r);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
      } else {
        setError(e instanceof Error ? e.message : 'Chyba');
      }
    }
  }, [day, router]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function run(action: () => Promise<string | void>) {
    setError(null);
    setInfo(null);
    try {
      const msg = await action();
      if (msg) setInfo(msg);
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
      return false;
    }
  }

  function addProduct(p: PosProduct) {
    setCart((c) => {
      const existing = c.find((l) => l.key === p.id);
      if (existing) {
        return c.map((l) => (l.key === p.id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...c,
        {
          key: p.id,
          name: p.name,
          unitPriceHellers: p.priceHellers,
          quantity: 1,
          item: { itemType: 'product', refId: p.id, quantity: 1 },
        },
      ];
    });
  }

  function addManual(e: React.FormEvent) {
    e.preventDefault();
    const unitPriceHellers = Math.round(manual.price * 100);
    setCart((c) => [
      ...c,
      {
        key: `manual-${Date.now()}`,
        name: manual.name,
        unitPriceHellers,
        quantity: 1,
        item: { itemType: 'manual', name: manual.name, unitPriceHellers, quantity: 1 },
      },
    ]);
    setManual({ name: '', price: 0 });
  }

  const total = cart.reduce((s, l) => s + l.unitPriceHellers * l.quantity, 0);

  async function checkout() {
    const ok = await run(async () => {
      const sale = await createPosSale({
        paymentMethod: method,
        items: cart.map((l) => ({ ...l.item, quantity: l.quantity })),
      });
      return `Prodáno, účtenka ${sale.receiptNumber}, ${kc(sale.totalHellers)}.`;
    });
    if (ok) setCart([]);
  }

  async function addNewProduct(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(async () => {
      await createPosProduct({
        name: productForm.name,
        priceHellers: Math.round(productForm.price * 100),
        vatRate: productForm.vatRate,
        tracksStock: true,
        stock: productForm.stock,
      });
    });
    if (ok) setProductForm({ name: '', price: 0, stock: 0, vatRate: 21 });
  }

  async function restock(p: PosProduct) {
    const raw = prompt(`Nový stav skladu pro „${p.name}“:`, String(p.stock));
    if (raw === null) return;
    const stock = Number(raw);
    if (!Number.isInteger(stock) || stock < 0) {
      setError('Sklad musí být celé číslo 0 nebo víc.');
      return;
    }
    await run(() => updatePosProduct(p.id, { stock }).then(() => undefined));
  }

  async function remove(p: PosProduct) {
    if (!confirm(`Odebrat zboží „${p.name}“?`)) return;
    await run(() => deletePosProduct(p.id));
  }

  const active = products.filter((p) => p.isActive);

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full">
        <h2 className="text-2xl font-bold mb-4">Pokladna</h2>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded mb-4">
            {info}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          <section className={card}>
            <h3 className="font-semibold mb-3">Přidat do účtu</h3>
            {active.length === 0 && (
              <p className="text-sm text-slate-500 mb-3">Zatím žádné zboží, přidejte ho níže.</p>
            )}
            <div className="flex flex-wrap gap-2 mb-4">
              {active.map((p) => (
                <button
                  key={p.id}
                  onClick={() => addProduct(p)}
                  disabled={p.tracksStock && p.stock <= 0}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-40"
                >
                  {p.name} · {kc(p.priceHellers)}
                  {p.tracksStock && <span className="text-slate-500"> ({p.stock} ks)</span>}
                </button>
              ))}
            </div>
            <form onSubmit={addManual} className="flex flex-wrap gap-2">
              <input
                required
                placeholder="Jiná položka, např. Střih"
                value={manual.name}
                onChange={(e) => setManual({ ...manual, name: e.target.value })}
                className={`${input} flex-1 min-w-[140px]`}
              />
              <input
                type="number"
                min={0}
                required
                aria-label="Cena v Kč"
                value={manual.price || ''}
                onChange={(e) => setManual({ ...manual, price: Number(e.target.value) || 0 })}
                className={`${input} w-24`}
              />
              <button type="submit" className="border border-slate-300 rounded px-3 py-2">
                Přidat
              </button>
            </form>
          </section>

          <section className={card} data-testid="pos-cart">
            <h3 className="font-semibold mb-3">Účet</h3>
            {cart.length === 0 && <p className="text-sm text-slate-500">Prázdný.</p>}
            <ul className="text-sm divide-y divide-slate-100 mb-3">
              {cart.map((l) => (
                <li key={l.key} className="py-1 flex justify-between gap-2">
                  <span>
                    {l.quantity}× {l.name}
                  </span>
                  <span className="flex gap-3">
                    {kc(l.unitPriceHellers * l.quantity)}
                    <button
                      onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}
                      className="text-red-600"
                      aria-label={`Odebrat ${l.name}`}
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <p className="font-semibold mb-3">Celkem {kc(total)}</p>
            <div className="flex gap-2">
              <select
                aria-label="Způsob platby"
                value={method}
                onChange={(e) => setMethod(e.target.value as PosPaymentMethod)}
                className={input}
              >
                {Object.entries(METHOD_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <button onClick={checkout} disabled={cart.length === 0} className={btn}>
                Zaplaceno
              </button>
            </div>
          </section>
        </div>

        <section className={card}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold">Tržba za den</h3>
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={input}
            />
          </div>
          {report && (
            <p className="text-sm mb-3">
              Celkem <strong>{kc(report.totals.totalHellers)}</strong> ({report.totals.count}{' '}
              {report.totals.count === 1
                ? 'prodej'
                : report.totals.count >= 2 && report.totals.count <= 4
                  ? 'prodeje'
                  : 'prodejů'}
              )
              {report.byMethod.map((m) => (
                <span key={m.paymentMethod} className="text-slate-600">
                  {' '}
                  · {METHOD_LABEL[m.paymentMethod] ?? m.paymentMethod} {kc(m.totalHellers)}
                </span>
              ))}
            </p>
          )}
          <ul className="text-sm divide-y divide-slate-100">
            {sales.map((s) => (
              <li key={s.id} className="py-1 flex justify-between">
                <span>
                  {new Date(s.createdAt).toLocaleTimeString('cs-CZ', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  · {s.receiptNumber} · {METHOD_LABEL[s.paymentMethod] ?? s.paymentMethod}
                </span>
                <span>{kc(s.totalHellers)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={card}>
          <h3 className="font-semibold mb-3">Zboží</h3>
          <table className="w-full text-sm mb-4">
            <thead className="border-b border-slate-200 text-left">
              <tr>
                <th className="py-2">Název</th>
                <th className="py-2">Cena</th>
                <th className="py-2">DPH</th>
                <th className="py-2">Sklad</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-2 font-medium">{p.name}</td>
                  <td className="py-2">{kc(p.priceHellers)}</td>
                  <td className="py-2">{p.vatRate} %</td>
                  <td className="py-2">{p.tracksStock ? `${p.stock} ks` : '—'}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <button onClick={() => restock(p)} className="text-brand-700 mr-3">
                      Naskladnit
                    </button>
                    <button onClick={() => remove(p)} className="text-red-600">
                      Odebrat
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <form onSubmit={addNewProduct} className="flex flex-wrap gap-2 items-end">
            <input
              required
              placeholder="Název, např. Vosk na vlasy"
              value={productForm.name}
              onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
              className={`${input} flex-1 min-w-[160px]`}
            />
            <label className="text-sm">
              Kč
              <input
                type="number"
                min={0}
                required
                value={productForm.price || ''}
                onChange={(e) =>
                  setProductForm({ ...productForm, price: Number(e.target.value) || 0 })
                }
                className={`${input} w-24 ml-1`}
              />
            </label>
            <label className="text-sm">
              DPH %
              <input
                type="number"
                min={0}
                max={100}
                value={productForm.vatRate}
                onChange={(e) =>
                  setProductForm({ ...productForm, vatRate: Number(e.target.value) || 0 })
                }
                className={`${input} w-20 ml-1`}
              />
            </label>
            <label className="text-sm">
              Kusů
              <input
                type="number"
                min={0}
                value={productForm.stock}
                onChange={(e) =>
                  setProductForm({ ...productForm, stock: Number(e.target.value) || 0 })
                }
                className={`${input} w-20 ml-1`}
              />
            </label>
            <button type="submit" className={btn}>
              Přidat zboží
            </button>
          </form>
        </section>
        <CashClosure />
      </main>
    </div>
  );
}
