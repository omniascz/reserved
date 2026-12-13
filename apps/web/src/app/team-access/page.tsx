'use client';

// Přístupy týmu: kdo se smí přihlásit do administrace. Majitel pozve člověka
// e-mailem, ten si heslo nastaví sám. Účet jde propojit s pracovníkem
// (holičem) — kalendář mu pak ukazuje rovnou jeho rezervace.

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  inviteTeamUser,
  listEmployees,
  listTeamUsers,
  resendTeamInvite,
  updateTeamUser,
  type AdminEmployee,
  type TeamRole,
  type TeamUser,
} from '@/lib/api';

const ROLE_LABEL: Record<TeamUser['role'], string> = {
  owner: 'Majitel',
  manager: 'Manažer',
  employee: 'Pracovník (holič)',
  receptionist: 'Recepce',
};

const field = 'w-full border border-slate-300 rounded px-3 py-2';

export default function TeamAccessPage() {
  const router = useRouter();
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [employees, setEmployees] = useState<AdminEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [role, setRole] = useState<TeamRole>('employee');
  const [employeeId, setEmployeeId] = useState('');

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [u, e] = await Promise.all([listTeamUsers(), listEmployees()]);
      setUsers(u);
      setEmployees(e);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
        return;
      }
      setError(e instanceof Error ? e.message : 'Načtení se nepovedlo.');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function fail(e: unknown) {
    setInfo(null);
    setError(e instanceof Error ? e.message : 'Akce se nepovedla.');
  }

  async function handleInvite(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    try {
      const u = await inviteTeamUser({
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        role,
        employeeId: employeeId || null,
      });
      setInfo(`Pozvánka odeslána na ${u.email}. Platí 3 dny.`);
      setEmail('');
      setFirstName('');
      setLastName('');
      setEmployeeId('');
      await reload();
    } catch (e) {
      fail(e);
    }
  }

  async function change(u: TeamUser, input: Parameters<typeof updateTeamUser>[1], ok: string) {
    setError(null);
    try {
      await updateTeamUser(u.id, input);
      setInfo(ok);
      await reload();
    } catch (e) {
      fail(e);
    }
  }

  const empName = (id: string | null) => {
    const e = employees.find((x) => x.id === id);
    return e ? e.displayName || `${e.firstName} ${e.lastName}` : '';
  };

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full space-y-6">
        <div>
          <h2 className="text-2xl font-bold">Přístupy týmu</h2>
          <p className="text-sm text-slate-500">
            Kdo se smí přihlásit do administrace. Pozvaný si heslo nastaví sám z odkazu v e-mailu.
          </p>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded">
            {info}
          </div>
        )}

        <form
          onSubmit={handleInvite}
          data-testid="invite-form"
          className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 grid grid-cols-2 gap-3 text-sm"
        >
          <h3 className="col-span-2 font-semibold">Pozvat člověka</h3>
          <label>
            Jméno
            <input
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className={field}
            />
          </label>
          <label>
            Příjmení
            <input
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={field}
            />
          </label>
          <label className="col-span-2">
            E-mail
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </label>
          <label>
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as TeamRole)}
              className={field}
            >
              <option value="employee">{ROLE_LABEL.employee}</option>
              <option value="receptionist">{ROLE_LABEL.receptionist}</option>
              <option value="manager">{ROLE_LABEL.manager}</option>
            </select>
          </label>
          <label>
            Propojit s pracovníkem
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className={field}
            >
              <option value="">— nepropojovat —</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.displayName || `${e.firstName} ${e.lastName}`}
                </option>
              ))}
            </select>
          </label>
          <div className="col-span-2 flex justify-end">
            <button
              type="submit"
              className="bg-brand-600 hover:bg-brand-700 text-white font-semibold px-5 py-2 rounded"
            >
              Poslat pozvánku
            </button>
          </div>
        </form>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Člověk</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Pracovník</th>
                <th className="px-4 py-3 font-semibold">Stav</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-500">
                    Načítám…
                  </td>
                </tr>
              )}
              {users.map((u) => (
                <tr key={u.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {u.firstName} {u.lastName}
                    </div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    {u.role === 'owner' ? (
                      ROLE_LABEL.owner
                    ) : (
                      <select
                        aria-label={`Role – ${u.email}`}
                        value={u.role}
                        onChange={(e) =>
                          change(u, { role: e.target.value as TeamRole }, 'Role změněna.')
                        }
                        className="border border-slate-300 rounded px-2 py-1"
                      >
                        <option value="employee">{ROLE_LABEL.employee}</option>
                        <option value="receptionist">{ROLE_LABEL.receptionist}</option>
                        <option value="manager">{ROLE_LABEL.manager}</option>
                      </select>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Pracovník – ${u.email}`}
                      value={u.employeeId ?? ''}
                      onChange={(e) =>
                        change(u, { employeeId: e.target.value || null }, 'Propojení uloženo.')
                      }
                      className="border border-slate-300 rounded px-2 py-1"
                    >
                      <option value="">—</option>
                      {employees.map((e) => (
                        <option key={e.id} value={e.id}>
                          {empName(e.id)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {!u.isActive ? 'Vypnutý' : u.invitePending ? 'Čeká na přijetí' : 'Aktivní'}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                    {u.invitePending && u.isActive && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await resendTeamInvite(u.id);
                            setError(null);
                            setInfo(`Pozvánka znovu odeslána na ${u.email}.`);
                          } catch (e) {
                            fail(e);
                          }
                        }}
                        className="text-brand-700 hover:underline font-medium"
                      >
                        Poslat znovu
                      </button>
                    )}
                    {u.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() =>
                          change(
                            u,
                            { isActive: !u.isActive },
                            u.isActive ? 'Přístup vypnut.' : 'Přístup zapnut.',
                          )
                        }
                        className="text-brand-700 hover:underline font-medium"
                      >
                        {u.isActive ? 'Vypnout přístup' : 'Zapnout přístup'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
