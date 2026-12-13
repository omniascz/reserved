'use client';

// Typ zákazníka (VIP, rizikový, zablokovaný) a sloučení duplicitní karty.

import { useEffect, useState } from 'react';
import {
  CUSTOMER_TYPE_LABEL,
  listCustomers,
  mergeCustomers,
  updateCustomer,
  type AdminCustomer,
} from '@/lib/api';

type CustomerType = 'regular' | 'vip' | 'corporate' | 'risky' | 'blocked';

export function CustomerTypeAndMerge({
  customer,
  onChanged,
}: {
  customer: AdminCustomer;
  onChanged: () => void;
}) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<AdminCustomer[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (search.trim().length < 2) {
      setFound([]);
      return;
    }
    const t = setTimeout(() => {
      listCustomers({ search })
        .then((list) => setFound(list.filter((c) => c.id !== customer.id).slice(0, 8)))
        .catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(t);
  }, [search, customer.id]);

  async function changeType(t: CustomerType) {
    try {
      await updateCustomer(customer.id, { customerType: t });
      setMsg({ ok: true, text: 'Uloženo.' });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Uložení se nepovedlo.' });
    }
  }

  async function merge(dup: AdminCustomer) {
    if (
      !window.confirm(
        `Sloučit kartu „${dup.firstName} ${dup.lastName}“ (${dup.email ?? dup.phone ?? 'bez kontaktu'}) ` +
          'do této karty? Rezervace, permanentky i poznámky se přesunou sem a druhá karta zmizí. ' +
          'Nejde vrátit zpět.',
      )
    )
      return;
    try {
      await mergeCustomers(customer.id, dup.id);
      setSearch('');
      setMsg({ ok: true, text: 'Karty sloučeny.' });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Sloučení se nepovedlo.' });
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 mb-6 grid md:grid-cols-2 gap-4 text-sm">
      <div>
        <label className="font-semibold block mb-2" htmlFor="customer-type">
          Typ zákazníka
        </label>
        <select
          id="customer-type"
          value={customer.customerType}
          onChange={(e) => changeType(e.target.value as CustomerType)}
          className="border border-slate-300 rounded px-3 py-2"
        >
          {Object.entries(CUSTOMER_TYPE_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        {customer.customerType === 'blocked' && (
          <p className="text-xs text-red-700 mt-1">
            Zablokovaný zákazník se nemůže objednat online (podle e-mailu ani telefonu). V
            administraci ho objednat jde.
          </p>
        )}
      </div>
      <div>
        <label className="font-semibold block mb-2" htmlFor="merge-search">
          Sloučit duplicitní kartu
        </label>
        <input
          id="merge-search"
          type="search"
          placeholder="Najít druhou kartu (jméno, e-mail, telefon)"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full border border-slate-300 rounded px-3 py-2"
        />
        <ul className="mt-1">
          {found.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between py-1 border-b border-slate-100"
            >
              <span>
                {c.firstName} {c.lastName}{' '}
                <span className="text-slate-500">{c.email ?? c.phone ?? ''}</span>
              </span>
              <button
                type="button"
                onClick={() => merge(c)}
                className="text-brand-700 hover:underline font-medium"
              >
                Sloučit sem
              </button>
            </li>
          ))}
        </ul>
      </div>
      {msg && (
        <p className={`md:col-span-2 ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
