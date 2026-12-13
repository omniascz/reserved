import { describe, expect, it } from 'vitest';
import { renderEmail, templateOverrideFromSettings } from '../templates.js';

const vars = {
  customerName: 'Jan',
  serviceName: 'Střih',
  employeeName: 'Adam',
  tenantName: 'Barber',
  startsAt: '2026-12-21T09:00:00.000Z',
  endsAt: '2026-12-21T09:45:00.000Z',
  referenceCode: 'B-1',
  timeZone: 'Europe/Prague',
};

describe('vlastní šablony salonu', () => {
  it('bez vlastního textu použije výchozí', () => {
    expect(templateOverrideFromSettings({}, 'booking_confirmed')).toBeNull();
    expect(renderEmail('booking_confirmed', vars as never).subject).toBe(
      'Potvrzení rezervace — Barber',
    );
  });

  it('vlastní text se vykreslí s proměnnými a místním časem', () => {
    const o = templateOverrideFromSettings(
      {
        messageTemplates: {
          booking_confirmed: { subject: 'Ahoj {{customerName}}', body: 'Čekáme tě {{startsAt}}.' },
        },
      },
      'booking_confirmed',
    );
    const r = renderEmail('booking_confirmed', vars as never, o);
    expect(r.subject).toBe('Ahoj Jan');
    expect(r.body).toMatch(/^Čekáme tě .*10:00/);
  });

  it('needitovatelné šablony vlastní text ignorují', () => {
    expect(
      templateOverrideFromSettings(
        { messageTemplates: { magic_link: { subject: 'x', body: 'y' } } },
        'magic_link',
      ),
    ).toBeNull();
  });
});
