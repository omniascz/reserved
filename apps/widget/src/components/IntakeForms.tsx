'use client';

// Vstupní dotazník / souhlas po rezervaci: pole formuláře + podpis prstem/myší.

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/I18nProvider';
import {
  getIntakeForms,
  submitIntakeForm,
  type IntakeFormField,
  type PublicIntakeForm,
} from '@/lib/api';

function SignaturePad({ label, onChange }: { label: string; onChange: (png: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  function pos(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      y: ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    };
  }
  return (
    <div>
      <canvas
        ref={ref}
        width={400}
        height={140}
        aria-label={label}
        className="w-full h-32 border border-slate-300 rounded bg-white touch-none"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const c = e.currentTarget.getContext('2d')!;
          const p = pos(e);
          c.lineWidth = 2;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const c = e.currentTarget.getContext('2d')!;
          const p = pos(e);
          c.lineTo(p.x, p.y);
          c.stroke();
        }}
        onPointerUp={(e) => {
          drawing.current = false;
          onChange(e.currentTarget.toDataURL('image/png'));
        }}
      />
      <button
        type="button"
        className="text-xs text-slate-500 underline"
        onClick={() => {
          const c = ref.current!;
          c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
          onChange('');
        }}
      >
        Smazat podpis
      </button>
    </div>
  );
}

function FormFill({
  slug,
  form,
  bookingId,
  email,
}: {
  slug: string;
  form: PublicIntakeForm;
  bookingId: string;
  email: string;
}) {
  const t = useT();
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const set = (k: string, v: string | boolean) => setAnswers((a) => ({ ...a, [k]: v }));
  const field = 'w-full border border-slate-300 rounded px-3 py-2';

  function input(f: IntakeFormField) {
    switch (f.type) {
      case 'textarea':
        return (
          <textarea
            required={f.required}
            className={field}
            onChange={(e) => set(f.key, e.target.value)}
          />
        );
      case 'select':
        return (
          <select
            required={f.required}
            className={field}
            defaultValue=""
            onChange={(e) => set(f.key, e.target.value)}
          >
            <option value="" disabled>
              —
            </option>
            {(f.options ?? []).map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        );
      case 'checkbox':
        return (
          <input
            type="checkbox"
            required={f.required}
            onChange={(e) => set(f.key, e.target.checked)}
          />
        );
      case 'date':
        return (
          <input
            type="date"
            required={f.required}
            className={field}
            onChange={(e) => set(f.key, e.target.value)}
          />
        );
      case 'signature':
        return <SignaturePad label={f.label} onChange={(v) => set(f.key, v)} />;
      default:
        return (
          <input
            required={f.required}
            className={field}
            onChange={(e) => set(f.key, e.target.value)}
          />
        );
    }
  }

  if (state === 'done') return <p className="text-emerald-700 text-sm">{t('intake.saved')}</p>;
  return (
    <form
      className="space-y-3 text-left"
      data-testid="intake-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const missingSig = form.fields.find(
          (f) => f.type === 'signature' && f.required && !answers[f.key],
        );
        if (missingSig) {
          setError(t('intake.signatureMissing'));
          return;
        }
        setState('busy');
        setError(null);
        try {
          await submitIntakeForm(slug, form.id, { bookingId, customerEmail: email, answers });
          setState('done');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Chyba');
          setState('idle');
        }
      }}
    >
      <h3 className="font-semibold">{form.name}</h3>
      {form.description && (
        <p className="text-sm text-slate-600 whitespace-pre-line">{form.description}</p>
      )}
      {form.fields.map((f) => (
        <label
          key={f.key}
          className={
            f.type === 'checkbox' ? 'flex gap-2 items-start text-sm' : 'block text-sm space-y-1'
          }
        >
          {f.type === 'checkbox' ? (
            <>
              {input(f)}
              <span>
                {f.label}
                {f.required && ' *'}
              </span>
            </>
          ) : (
            <>
              <span>
                {f.label}
                {f.required && ' *'}
              </span>
              {input(f)}
            </>
          )}
        </label>
      ))}
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={state === 'busy'}
        className="bg-brand-600 hover:bg-brand-700 text-white font-semibold px-4 py-2 rounded-lg disabled:opacity-50"
      >
        {t('intake.submit')}
      </button>
    </form>
  );
}

export function IntakeForms({
  slug,
  serviceId,
  bookingId,
  email,
}: {
  slug: string;
  serviceId: string;
  bookingId: string;
  email: string;
}) {
  const t = useT();
  const [forms, setForms] = useState<PublicIntakeForm[]>([]);
  useEffect(() => {
    getIntakeForms(slug, serviceId)
      .then(setForms)
      .catch(() => setForms([]));
  }, [slug, serviceId]);
  if (forms.length === 0) return null;
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 max-w-md mx-auto space-y-4">
      <p className="text-sm text-slate-600">{t('intake.intro')}</p>
      {forms.map((f) => (
        <FormFill key={f.id} slug={slug} form={f} bookingId={bookingId} email={email} />
      ))}
    </section>
  );
}
