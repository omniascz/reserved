'use client';

// Kontaktní formulář webu salonu → zpráva přijde do Schránky v administraci a e-mailem majiteli.

import { useState } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

export function ContactForm({ slug, roundedClass }: { slug: string; roundedClass: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const val = (k: string) => String(f.get(k) ?? '').trim();
    if (!val('email') && !val('phone')) {
      setError('Vyplňte e-mail nebo telefon, ať se vám můžeme ozvat.');
      return;
    }
    setState('busy');
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/public/${slug}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: val('name'),
          email: val('email') || null,
          phone: val('phone') || null,
          message: val('message'),
          website: val('website'),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? 'Zprávu se nepodařilo odeslat.');
      }
      setState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Zprávu se nepodařilo odeslat.');
      setState('idle');
    }
  }

  if (state === 'sent') {
    return (
      <p role="status" className="mt-8 font-medium">
        Děkujeme, zpráva odešla. Ozveme se vám.
      </p>
    );
  }
  const field = `w-full border border-current/20 bg-transparent px-3 py-2 ${roundedClass}`;
  return (
    <form onSubmit={send} className="mt-8 space-y-3" data-testid="contact-form">
      <p className="font-medium">Napište nám</p>
      <input
        name="name"
        required
        minLength={2}
        placeholder="Jméno"
        aria-label="Jméno"
        className={field}
      />
      <input name="email" type="email" placeholder="E-mail" aria-label="E-mail" className={field} />
      <input name="phone" type="tel" placeholder="Telefon" aria-label="Telefon" className={field} />
      <textarea
        name="message"
        required
        minLength={5}
        rows={4}
        placeholder="Zpráva"
        aria-label="Zpráva"
        className={field}
      />
      {/* Past na roboty — skryté pro lidi. */}
      <input
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={state === 'busy'}
        className={`px-5 py-2 border border-current font-medium disabled:opacity-50 ${roundedClass}`}
      >
        Odeslat
      </button>
    </form>
  );
}
