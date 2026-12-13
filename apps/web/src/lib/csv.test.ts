import { describe, expect, it } from 'vitest';
import { mapCustomerCsv, parseCsv, toCsv } from './csv';

describe('CSV zákazníků', () => {
  it('rozpozná středník, uvozovky a české hlavičky', () => {
    const text =
      '﻿Jméno;Příjmení;E-mail;Telefon;Datum narození;Poznámka;Souhlas\r\n' +
      'Jan;Novák;JAN@x.cz;777 111 222;5.3.1990;"vousy; krátce";ano\r\n' +
      ';;;;;;\r\n' +
      'Eva;"Malá ""Ewa""";;+420777333444;1985-12-01;;\r\n';
    const { rows, columns } = mapCustomerCsv(text);
    expect(columns).toHaveLength(7);
    expect(rows).toEqual([
      {
        firstName: 'Jan',
        lastName: 'Novák',
        email: 'JAN@x.cz',
        phone: '777 111 222',
        dateOfBirth: '1990-03-05',
        note: 'vousy; krátce',
        marketingOptIn: true,
      },
      {
        firstName: 'Eva',
        lastName: 'Malá "Ewa"',
        email: null,
        phone: '+420777333444',
        dateOfBirth: '1985-12-01',
        note: null,
        marketingOptIn: false,
      },
    ]);
  });

  it('celé jméno v jednom sloupci, čárka jako oddělovač', () => {
    const { rows } = mapCustomerCsv('Name,Email,Phone\nPetr Pavel Svoboda,p@x.cz,\n');
    expect(rows[0]).toMatchObject({
      firstName: 'Petr',
      lastName: 'Pavel Svoboda',
      email: 'p@x.cz',
    });
  });

  it('export a zpětné načtení dá stejné buňky', () => {
    const data = [
      ['Jméno', 'Poznámka'],
      ['Ája', 'řádek;s "uvozovkou"\nnový'],
    ];
    expect(parseCsv(toCsv(data))).toEqual(data);
  });
});
