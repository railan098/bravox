/** Fuso usado em toda a interface: Mozarlândia (GO) segue o horário de Brasília. */
export const TIME_ZONE = 'America/Sao_Paulo';

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function zonedParts(date: Date): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return out;
}

/** Diferença, em minutos, entre o relógio local de São Paulo e o UTC nesse instante. */
export function offsetMinutes(date: Date): number {
  const p = zonedParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Instante ISO → valor de <input type="datetime-local"> no horário de São Paulo. */
export function toZonedInput(iso: string | null): string {
  if (!iso) return '';
  const p = zonedParts(new Date(iso));
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Valor de <input type="datetime-local"> no horário de São Paulo → instante ISO com fuso. */
export function fromZonedInput(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let instant = wall - offsetMinutes(new Date(wall)) * 60000;
  instant = wall - offsetMinutes(new Date(instant)) * 60000;
  return new Date(instant).toISOString();
}

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** "sáb., 14/12, 07:00" */
export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso));
}

/** Texto curto de validade para a fila. */
export function validityText(startsAt: string | null, endsAt: string | null): string {
  if (!startsAt && !endsAt) return 'Sem prazo definido';
  if (startsAt && endsAt) return `${formatDateTime(startsAt)} até ${formatDateTime(endsAt)}`;
  if (startsAt) return `A partir de ${formatDateTime(startsAt)}`;
  return `Até ${formatDateTime(endsAt as string)}`;
}
