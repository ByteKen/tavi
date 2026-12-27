import { ScriptFailure } from './script.types';
import type { ArgGetter } from './script-outputs';
import type { AstEnumMember, ScriptEnumVal, ScriptMapEntry, ScriptMapVal, ScriptRuntimeVal, SrcLoc } from './script.types';

const MAX_MAP_SIZE = 20_000;

export interface UserEnumDef {
  name: string;
  members: readonly ScriptEnumVal[];
  byName: ReadonlyMap<string, ScriptEnumVal>;
  byTitle: ReadonlyMap<string, ScriptEnumVal>;
}

export function createUserEnumDef(name: string, rawMembers: readonly AstEnumMember[]): UserEnumDef {
  const members: ScriptEnumVal[] = [];
  const byName = new Map<string, ScriptEnumVal>();
  const byTitle = new Map<string, ScriptEnumVal>();
  for (const m of rawMembers) {
    const ev: ScriptEnumVal = { __enum: name, name: m.name, title: m.title };
    members.push(ev);
    byName.set(m.name, ev);
    byTitle.set(m.title, ev);
  }
  return { name, members, byName, byTitle };
}

export function isEnumVal(v: ScriptRuntimeVal | undefined): v is ScriptEnumVal {
  return typeof v === 'object' && v !== null && '__enum' in v;
}

export function isMapVal(v: ScriptRuntimeVal | undefined): v is ScriptMapVal {
  return typeof v === 'object' && v !== null && '__map' in v;
}

/** Value-aware equality handling Pine enum members as well as JS primitives. */
export function equalsRuntimeVal(a: ScriptRuntimeVal | undefined, b: ScriptRuntimeVal | undefined): boolean {
  if (a === b) return true;
  if (isEnumVal(a) && isEnumVal(b)) return a.__enum === b.__enum && a.name === b.name;
  return false;
}

/** Normalizes any valid Pine map key (`string`, `int`, `float`, `bool`, `color`, `enum`) to a unique token. */
export function mapKeyToken(key: ScriptRuntimeVal | undefined): string | null {
  if (key === null || key === undefined) return null;
  if (typeof key === 'number') return Number.isFinite(key) ? `n:${key}` : null;
  if (typeof key === 'string') return `s:${key}`;
  if (typeof key === 'boolean') return `b:${key ? 1 : 0}`;
  if (isEnumVal(key)) return `e:${key.__enum}:${key.name}`;
  return null;
}

/** Dispatches Pine `map.*` calls (`new`, `put`, `put_all`, `get`, `remove`, `contains`, `keys`, `values`, `size`, `clear`, `copy`). */
export function dispatchMapCall(fn: string, getArg: ArgGetter, loc: SrcLoc): ScriptRuntimeVal {
  if (fn === 'new') {
    return { __map: new Map<string, ScriptMapEntry>() };
  }
  const target = getArg(0, 'id');
  if (!isMapVal(target)) return fn === 'size' ? 0 : fn === 'contains' ? false : null;
  const map = target.__map;

  switch (fn) {
    case 'size': return map.size;
    case 'clear': map.clear(); return null;
    case 'copy': {
      const next = new Map<string, ScriptMapEntry>();
      for (const [tk, entry] of map) next.set(tk, { key: entry.key, val: entry.val });
      return { __map: next };
    }
    case 'contains': {
      const tk = mapKeyToken(getArg(1, 'key'));
      return tk !== null && map.has(tk);
    }
    case 'get': {
      const tk = mapKeyToken(getArg(1, 'key'));
      return tk !== null ? (map.get(tk)?.val ?? null) : null;
    }
    case 'put': {
      const rawKey = getArg(1, 'key') ?? null;
      const tk = mapKeyToken(rawKey);
      if (tk === null) return null;
      const val = getArg(2, 'value') ?? null;
      const prev = map.get(tk)?.val ?? null;
      if (!map.has(tk) && map.size >= MAX_MAP_SIZE) {
        throw new ScriptFailure(`Map exceeded max size (${MAX_MAP_SIZE})`, loc.line, loc.col);
      }
      map.set(tk, { key: rawKey, val });
      return prev;
    }
    case 'put_all': {
      const other = getArg(1, 'id2');
      if (!isMapVal(other)) return null;
      for (const [tk, entry] of other.__map) {
        if (!map.has(tk) && map.size >= MAX_MAP_SIZE) {
          throw new ScriptFailure(`Map exceeded max size (${MAX_MAP_SIZE})`, loc.line, loc.col);
        }
        map.set(tk, { key: entry.key, val: entry.val });
      }
      return null;
    }
    case 'remove': {
      const tk = mapKeyToken(getArg(1, 'key'));
      if (tk === null) return null;
      const prev = map.get(tk)?.val ?? null;
      map.delete(tk);
      return prev;
    }
    case 'keys': {
      const out: ScriptRuntimeVal[] = [];
      for (const entry of map.values()) out.push(entry.key);
      return { __array: out };
    }
    case 'values': {
      const out: ScriptRuntimeVal[] = [];
      for (const entry of map.values()) out.push(entry.val);
      return { __array: out };
    }
    default:
      throw new ScriptFailure(`Unsupported map.${fn}()`, loc.line, loc.col);
  }
}
