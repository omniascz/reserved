'use client';

// Sklad: co dochází, příjem dodávky, inventura, odpis, spotřeba materiálu u služeb,
// dodavatelé a historie pohybů. Zboží samotné se zakládá v Pokladně.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  getAccessToken,
  inventoryApi,
  listPosProducts,
  listServices,
  updatePosProduct,
  type AdminService,
  type LowStockRow,
  type PosProduct,
  type StockMovement,
  type Supplier,
} from '@/lib/api';

const card = 'bg-white rounded-xl shadow-sm border border-slate-200 p-5 mb-6';
const input = 'border border-slate-300 rounded px-2 py-1';
const btn = 'bg-brand-600 hover:bg-brand-700 text-white font-semibold px-3 py-1.5 rounded text-sm';
const KIND: Record<StockMovement['kind'], string> = {
  receipt: 'Příjem',
  stocktake: 'Inventura',
  usage: 'Spotřeba při službě',
  sale: 'Prodej',
  writeoff: 'Odpis',
};

export default function InventoryPage() {
  const router = useRouter();
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [low, setLow] = useState<LowStockRow[]>([]);
  const [moves, setMoves] = useState<StockMovement[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [p, s, l, m, sv] = await Promise.all([
        listPosProducts(),
        inventoryApi.suppliers(),
        inventoryApi.lowStock(),
        inventoryApi.movements(),
        listServices(),
      ]);
      setProducts(p.filter((x) => x.tracksStock));
      setSuppliers(s);
      setLow(l);
      setMoves(m);
      setServices(sv);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Sklad se nenačetl.');
    }
  }, []);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    void reload();
  }, [router, reload]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Akce se nepovedla.');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full">
        <h2 className="text-2xl font-bold mb-2">Sklad</h2>
        <p className="text-sm text-slate-600 mb-4">
          Zboží zakládáte v Pokladně. Tady přijímáte dodávky, děláte inventuru a nastavujete, kolik
          materiálu se spotřebuje při službě (odečte se po dokončení návštěvy).
        </p>
        {msg && (
          <p className="mb-4 text-sm" role="status">
            {msg}
          </p>
        )}

        <section className={card} data-testid="low-stock">
          <h3 className="font-semibold mb-2">Dochází</h3>
          {low.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nic nedochází (nebo nemáte nastavenou minimální zásobu).
            </p>
          ) : (
            <ul className="text-sm">
              {low.map((r) => (
                <li key={r.id}>
                  <b>{r.name}</b>: {r.stock} ks (minimum {r.minStock})
                  {r.supplierName &&
                    ` — dodavatel ${r.supplierName}${r.supplierEmail ? `, ${r.supplierEmail}` : ''}`}
                </li>
              ))}
            </ul>
          )}
        </section>

        <StockTable products={products} suppliers={suppliers} act={act} />
        <Receive products={products} suppliers={suppliers} act={act} />
        <WriteOff products={products} act={act} />
        <ServiceUsage products={products} services={services} act={act} />
        <Suppliers suppliers={suppliers} act={act} />

        <section className={card} data-testid="stock-movements">
          <h3 className="font-semibold mb-2">Historie pohybů</h3>
          <table className="w-full text-sm">
            <thead className="text-left border-b border-slate-200">
              <tr>
                <th className="py-1">Kdy</th>
                <th>Zboží</th>
                <th>Pohyb</th>
                <th>Změna</th>
                <th>Stav po</th>
                <th>Poznámka</th>
              </tr>
            </thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m.id} className="border-b border-slate-100">
                  <td className="py-1">{new Date(m.createdAt).toLocaleString('cs-CZ')}</td>
                  <td>{m.productName}</td>
                  <td>{KIND[m.kind] ?? m.kind}</td>
                  <td>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                  <td>{m.stockAfter}</td>
                  <td>{m.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

/** Stav skladu + inventura (napočítané kusy) + minimum a dodavatel. */
function StockTable({
  products,
  suppliers,
  act,
}: {
  products: PosProduct[];
  suppliers: Supplier[];
  act: Act;
}) {
  const [counted, setCounted] = useState<Record<string, string>>({});
  return (
    <section className={card} data-testid="stocktake">
      <h3 className="font-semibold mb-2">Stav a inventura</h3>
      <table className="w-full text-sm">
        <thead className="text-left border-b border-slate-200">
          <tr>
            <th className="py-1">Zboží</th>
            <th>Stav</th>
            <th>Napočítáno</th>
            <th>Minimum</th>
            <th>Dodavatel</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id} className="border-b border-slate-100">
              <td className="py-1">{p.name}</td>
              <td>{p.stock}</td>
              <td>
                <input
                  aria-label={`Napočítáno ${p.name}`}
                  inputMode="numeric"
                  className={`${input} w-20`}
                  value={counted[p.id] ?? ''}
                  onChange={(e) => setCounted({ ...counted, [p.id]: e.target.value })}
                />
              </td>
              <td>
                <input
                  aria-label={`Minimum ${p.name}`}
                  inputMode="numeric"
                  className={`${input} w-20`}
                  defaultValue={p.minStock ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    const minStock = v === '' ? null : Number(v);
                    if (
                      minStock !== (p.minStock ?? null) &&
                      (minStock === null || Number.isInteger(minStock))
                    )
                      void act(() => updatePosProduct(p.id, { minStock }), 'Minimum uloženo.');
                  }}
                />
              </td>
              <td>
                <select
                  aria-label={`Dodavatel ${p.name}`}
                  className={input}
                  value={p.supplierId ?? ''}
                  onChange={(e) =>
                    void act(
                      () => updatePosProduct(p.id, { supplierId: e.target.value || null }),
                      'Dodavatel uložen.',
                    )
                  }
                >
                  <option value="">—</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className={`${btn} mt-3`}
        onClick={() => {
          const items = Object.entries(counted)
            .filter(([, v]) => v.trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0)
            .map(([productId, v]) => ({ productId, counted: Number(v) }));
          if (items.length === 0) return;
          void act(async () => {
            await inventoryApi.stocktake({ note: 'Inventura', items });
            setCounted({});
          }, `Inventura uložena (${items.length} položek).`);
        }}
      >
        Uložit inventuru
      </button>
    </section>
  );
}

function Receive({
  products,
  suppliers,
  act,
}: {
  products: PosProduct[];
  suppliers: Supplier[];
  act: Act;
}) {
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [supplierId, setSupplierId] = useState('');
  return (
    <section className={card} data-testid="stock-receipt">
      <h3 className="font-semibold mb-2">Příjem dodávky</h3>
      <div className="flex flex-wrap gap-2 text-sm">
        <select
          aria-label="Zboží"
          className={input}
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
        >
          <option value="">Zboží…</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Počet kusů"
          placeholder="ks"
          inputMode="numeric"
          className={`${input} w-20`}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <input
          aria-label="Nákupní cena za kus (Kč)"
          placeholder="Kč/ks"
          inputMode="decimal"
          className={`${input} w-24`}
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
        <select
          aria-label="Dodavatel"
          className={input}
          value={supplierId}
          onChange={(e) => setSupplierId(e.target.value)}
        >
          <option value="">Dodavatel…</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={btn}
          disabled={!productId || !(Number(qty) > 0)}
          onClick={() =>
            void act(async () => {
              await inventoryApi.receive({
                supplierId: supplierId || null,
                note: null,
                items: [
                  {
                    productId,
                    quantity: Number(qty),
                    costHellers: cost.trim()
                      ? Math.round(Number(cost.replace(',', '.')) * 100)
                      : null,
                  },
                ],
              });
              setQty('');
              setCost('');
            }, 'Dodávka přijata.')
          }
        >
          Přijmout
        </button>
      </div>
    </section>
  );
}

function WriteOff({ products, act }: { products: PosProduct[]; act: Act }) {
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  return (
    <section className={card} data-testid="stock-writeoff">
      <h3 className="font-semibold mb-2">Odpis (rozbité, prošlé)</h3>
      <div className="flex flex-wrap gap-2 text-sm">
        <select
          aria-label="Zboží k odpisu"
          className={input}
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
        >
          <option value="">Zboží…</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Počet kusů k odpisu"
          placeholder="ks"
          inputMode="numeric"
          className={`${input} w-20`}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <input
          aria-label="Důvod odpisu"
          placeholder="Důvod"
          className={`${input} flex-1 min-w-40`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className={btn}
          disabled={!productId || !(Number(qty) > 0) || !note.trim()}
          onClick={() =>
            void act(async () => {
              await inventoryApi.writeOff({ productId, quantity: Number(qty), note: note.trim() });
              setQty('');
              setNote('');
            }, 'Odepsáno.')
          }
        >
          Odepsat
        </button>
      </div>
    </section>
  );
}

function ServiceUsage({
  products,
  services,
  act,
}: {
  products: PosProduct[];
  services: AdminService[];
  act: Act;
}) {
  const [serviceId, setServiceId] = useState('');
  const [items, setItems] = useState<Array<{ productId: string; quantity: number }>>([]);
  useEffect(() => {
    if (!serviceId) return setItems([]);
    inventoryApi
      .getUsage(serviceId)
      .then((r) => setItems(r.map(({ productId, quantity }) => ({ productId, quantity }))))
      .catch(() => setItems([]));
  }, [serviceId]);
  return (
    <section className={card} data-testid="service-usage">
      <h3 className="font-semibold mb-2">Spotřeba materiálu u služby</h3>
      <select
        aria-label="Služba"
        className={`${input} mb-2`}
        value={serviceId}
        onChange={(e) => setServiceId(e.target.value)}
      >
        <option value="">Vyberte službu…</option>
        {services.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {serviceId && (
        <div className="space-y-2 text-sm">
          {items.map((it, i) => (
            <div key={i} className="flex gap-2">
              <select
                aria-label={`Materiál ${i + 1}`}
                className={input}
                value={it.productId}
                onChange={(e) =>
                  setItems(items.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))
                }
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                aria-label={`Kusů ${i + 1}`}
                inputMode="numeric"
                className={`${input} w-20`}
                value={it.quantity}
                onChange={(e) =>
                  setItems(
                    items.map((x, j) =>
                      j === i ? { ...x, quantity: Number(e.target.value) || 1 } : x,
                    ),
                  )
                }
              />
              <button
                type="button"
                className="text-red-600"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="flex gap-3">
            {products.length > 0 && (
              <button
                type="button"
                className="text-brand-700 hover:underline"
                onClick={() => setItems([...items, { productId: products[0]!.id, quantity: 1 }])}
              >
                + Přidat materiál
              </button>
            )}
            <button
              type="button"
              className={btn}
              onClick={() =>
                void act(() => inventoryApi.setUsage(serviceId, items), 'Spotřeba uložena.')
              }
            >
              Uložit spotřebu
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Suppliers({ suppliers, act }: { suppliers: Supplier[]; act: Act }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  return (
    <section className={card} data-testid="suppliers">
      <h3 className="font-semibold mb-2">Dodavatelé</h3>
      <ul className="text-sm mb-3">
        {suppliers.map((s) => (
          <li key={s.id} className="flex gap-2">
            <b>{s.name}</b> {s.email} {s.phone}
            <button
              type="button"
              className="text-red-600 ml-auto"
              onClick={() => void act(() => inventoryApi.deleteSupplier(s.id), 'Dodavatel smazán.')}
            >
              Smazat
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 text-sm">
        <input
          aria-label="Název dodavatele"
          placeholder="Název"
          className={input}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="E-mail dodavatele"
          placeholder="E-mail"
          type="email"
          className={input}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          aria-label="Telefon dodavatele"
          placeholder="Telefon"
          className={input}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <button
          type="button"
          className={btn}
          disabled={!name.trim()}
          onClick={() =>
            void act(async () => {
              await inventoryApi.createSupplier({
                name: name.trim(),
                email: email.trim() || null,
                phone: phone.trim() || null,
                note: null,
              });
              setName('');
              setEmail('');
              setPhone('');
            }, 'Dodavatel přidán.')
          }
        >
          Přidat
        </button>
      </div>
    </section>
  );
}
