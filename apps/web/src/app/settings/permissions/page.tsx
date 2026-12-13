'use client';

// Doladění oprávnění pro role Pracovník a Recepce. Majitel a manažer mají vždy vše.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  getAccessToken,
  getRolePermissions,
  updateRolePermissions,
  type RolePermissions,
} from '@/lib/api';

const ROWS: Array<{ key: keyof RolePermissions['employee']; label: string }> = [
  { key: 'seeAllCalendars', label: 'Vidí rezervace všech pracovníků (jinak jen své)' },
  { key: 'seeClientContacts', label: 'Vidí e-mail a telefon klientů' },
  { key: 'manageBookings', label: 'Smí zakládat, měnit a rušit rezervace' },
  { key: 'usePos', label: 'Smí používat pokladnu (prodej, uzávěrka)' },
];

export default function PermissionsPage() {
  const router = useRouter();
  const [perms, setPerms] = useState<RolePermissions | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    getRolePermissions()
      .then(setPerms)
      .catch((e) => setMsg(e instanceof Error ? e.message : 'Nepodařilo se načíst.'));
  }, [router]);

  async function save() {
    if (!perms) return;
    try {
      setPerms(await updateRolePermissions(perms));
      setMsg('Uloženo.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Uložení se nepovedlo.');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <NavHeader />
      <main className="max-w-3xl mx-auto p-6">
        <h1 className="text-3xl font-bold mb-2">Oprávnění rolí</h1>
        <p className="text-slate-600 mb-6">
          Majitel a manažer mají vždy všechna práva. Pro pracovníky a recepci tu práva doladíte.
          Reporty, export klientů a sklad vidí jen majitel a manažer.
        </p>
        {perms && (
          <section
            className="bg-white border border-slate-200 rounded-xl p-6"
            data-testid="role-permissions"
          >
            <table className="w-full text-sm">
              <thead className="text-left border-b border-slate-200">
                <tr>
                  <th className="py-2">Právo</th>
                  <th className="py-2 text-center">Pracovník</th>
                  <th className="py-2 text-center">Recepce</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r) => (
                  <tr key={r.key} className="border-b border-slate-100">
                    <td className="py-2">{r.label}</td>
                    {(['employee', 'receptionist'] as const).map((role) => (
                      <td key={role} className="text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.label} – ${role === 'employee' ? 'pracovník' : 'recepce'}`}
                          checked={perms[role][r.key]}
                          onChange={(e) =>
                            setPerms({
                              ...perms,
                              [role]: { ...perms[role], [r.key]: e.target.checked },
                            })
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              type="button"
              onClick={save}
              className="mt-4 bg-brand-600 hover:bg-brand-700 text-white font-semibold px-4 py-2 rounded"
            >
              Uložit
            </button>
          </section>
        )}
        {msg && <p className="mt-3 text-sm">{msg}</p>}
      </main>
    </div>
  );
}
