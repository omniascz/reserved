// CSV pro import/export zákazníků. Excel v Česku ukládá CSV se středníkem,
// jiné systémy s čárkou — oddělovač se pozná z hlavičky.

/** Rozparsuje CSV text na řádky buněk (uvozovky, "" uvnitř, nové řádky v buňce). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Buňka do CSV (středník, uvozovky jen když je potřeba). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM, aby Excel poznal UTF-8 (jinak rozbije diakritiku).
  return '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
}

export interface ImportCustomerRow {
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  note: string | null;
  marketingOptIn: boolean;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const HEADERS: Record<keyof ImportCustomerRow | 'fullName', string[]> = {
  fullName: ['jmenoaprijmeni', 'celejmeno', 'name', 'fullname', 'zakaznik', 'klient', 'client'],
  firstName: ['jmeno', 'krestnijmeno', 'firstname', 'givenname'],
  lastName: ['prijmeni', 'lastname', 'surname', 'familyname'],
  email: ['email', 'mail', 'emailovaadresa'],
  phone: ['telefon', 'tel', 'mobil', 'phone', 'mobile', 'telefonnicislo', 'mobilenumber'],
  dateOfBirth: ['datumnarozeni', 'narozeni', 'narozeniny', 'birthday', 'dateofbirth', 'birthdate'],
  note: ['poznamka', 'poznamky', 'note', 'notes'],
  marketingOptIn: ['souhlas', 'marketing', 'souhlasmarketing', 'marketingoptin', 'newsletter'],
};

/** D.M.RRRR / RRRR-MM-DD / D/M/RRRR → RRRR-MM-DD, jinak null. */
function toIsoDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

/**
 * Převede CSV zákazníků na řádky importu. Sloupce se poznají podle názvu
 * v hlavičce (česky i anglicky). Vrací i seznam rozpoznaných sloupců.
 */
export function mapCustomerCsv(text: string): { rows: ImportCustomerRow[]; columns: string[] } {
  const [header, ...data] = parseCsv(text);
  if (!header) return { rows: [], columns: [] };
  const idx: Partial<Record<keyof typeof HEADERS, number>> = {};
  header.forEach((h, i) => {
    const n = norm(h);
    for (const [key, names] of Object.entries(HEADERS) as [keyof typeof HEADERS, string[]][]) {
      if (idx[key] === undefined && names.includes(n)) idx[key] = i;
    }
  });
  const get = (r: string[], k: keyof typeof HEADERS) =>
    idx[k] === undefined ? '' : (r[idx[k]!] ?? '').trim();

  const rows = data.map((r) => {
    let firstName = get(r, 'firstName');
    let lastName = get(r, 'lastName');
    if (!firstName && !lastName) {
      const parts = get(r, 'fullName').split(/\s+/).filter(Boolean);
      firstName = parts[0] ?? '';
      lastName = parts.slice(1).join(' ');
    }
    const opt = norm(get(r, 'marketingOptIn'));
    return {
      firstName,
      lastName: lastName || null,
      email: get(r, 'email') || null,
      phone: get(r, 'phone') || null,
      dateOfBirth: toIsoDate(get(r, 'dateOfBirth')),
      note: get(r, 'note') || null,
      marketingOptIn: ['ano', 'yes', 'true', '1', 'x'].includes(opt),
    };
  });
  const columns = (Object.keys(idx) as (keyof typeof HEADERS)[]).map((k) => header[idx[k]!]!);
  return { rows, columns };
}
