import { createUserEnumDef } from './script-map';
import { registerUserMethod } from './script-oop';
import { parseScript } from './script-parser';
import { ScriptFailure } from './script.types';
import type { UserFn } from './script-call-dispatch';
import type { UserEnumDef } from './script-map';
import type { UserMethodDef, UserTypeDef } from './script-oop';
import type { AstStmt, SavedScript, SrcLoc } from './script.types';

const MAX_IMPORT_DEPTH = 6;
const LIB_DECL_RE = /\blibrary\s*\(\s*["']([^"']+)["']/;

export interface ImportedLibBundle {
  readonly alias: string;
  readonly name: string;
  readonly fns: ReadonlyMap<string, UserFn>;
  readonly allFns: ReadonlyMap<string, UserFn>;
  readonly types: ReadonlyMap<string, UserTypeDef>;
  readonly enums: ReadonlyMap<string, UserEnumDef>;
}

function normalizeLibKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/** Extracts the library base name from either `"MyLib"` or TradingView `"user/MyLib/1"` paths. */
function extractLibBaseName(rawPath: string): string {
  const segs = rawPath.split('/').map((s) => s.trim()).filter(Boolean);
  if (segs.length >= 2 && /^\d+$/.test(segs[segs.length - 1])) return segs[segs.length - 2];
  return segs[segs.length - 1] ?? rawPath.trim();
}

/** Builds a lookup map of local workspace saved scripts usable by `import <Lib> as <alias>`. */
export function buildWorkspaceLibrariesMap(scripts: readonly SavedScript[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of scripts) {
    if (!s.code) continue;
    if (s.name) out[s.name.trim()] = s.code;
    if (s.id) out[s.id] = s.code;
    const m = LIB_DECL_RE.exec(s.code);
    if (m?.[1]) out[m[1].trim()] = s.code;
  }
  return out;
}

function findLibrarySource(rawPath: string, libraries: Record<string, string> | undefined): { key: string; code: string } | null {
  if (!libraries) return null;
  if (libraries[rawPath]) return { key: rawPath, code: libraries[rawPath] };
  const base = extractLibBaseName(rawPath);
  if (libraries[base]) return { key: base, code: libraries[base] };
  const normPath = normalizeLibKey(rawPath);
  const normBase = normalizeLibKey(base);
  for (const [k, code] of Object.entries(libraries)) {
    const nk = normalizeLibKey(k);
    if (nk === normPath || nk === normBase) return { key: k, code };
  }
  return null;
}

/**
 * Loads local workspace libraries referenced by `import` statements into `importedLibs`,
 * registering exported methods on `userMethods` and enforcing cycle/depth protection.
 */
export function loadImportedLibraries(
  ast: readonly AstStmt[],
  libraries: Record<string, string> | undefined,
  userMethods: Map<string, UserMethodDef[]>,
  userEnums: Map<string, UserEnumDef>,
  visited = new Set<string>(),
  depth = 0,
): Map<string, ImportedLibBundle> {
  const imported = new Map<string, ImportedLibBundle>();
  for (const s of ast) {
    if (s.kind !== 'import') continue;
    const hit = findLibrarySource(s.path, libraries);
    if (!hit) {
      throw new ScriptFailure(`Local library '${s.path}' not found in workspace scripts`, s.loc.line, s.loc.col);
    }
    const visitKey = normalizeLibKey(hit.key);
    if (visited.has(visitKey)) {
      throw new ScriptFailure(`Circular library import detected: '${s.path}'`, s.loc.line, s.loc.col);
    }
    if (depth >= MAX_IMPORT_DEPTH) {
      throw new ScriptFailure(`Max library import depth (${MAX_IMPORT_DEPTH}) exceeded`, s.loc.line, s.loc.col);
    }
    const nextVisited = new Set(visited);
    nextVisited.add(visitKey);
    const libAst = parseScript(hit.code);
    // Support transitive imports inside the library itself
    const nested = loadImportedLibraries(libAst, libraries, userMethods, userEnums, nextVisited, depth + 1);
    const bundle = compileLibraryBundle(s.alias, hit.key, libAst, userMethods, userEnums, nested);
    imported.set(s.alias, bundle);
  }
  return imported;
}

function compileLibraryBundle(
  alias: string,
  name: string,
  libAst: readonly AstStmt[],
  userMethods: Map<string, UserMethodDef[]>,
  userEnums: Map<string, UserEnumDef>,
  nestedLibs: Map<string, ImportedLibBundle>,
): ImportedLibBundle {
  const hasExplicitExports = libAst.some(
    (st) => (st.kind === 'fn-decl' || st.kind === 'type-decl' || st.kind === 'method-decl' || st.kind === 'enum-decl') && Boolean(st.exported),
  );
  const allFns = new Map<string, UserFn>();
  const fns = new Map<string, UserFn>();
  const types = new Map<string, UserTypeDef>();
  const enums = new Map<string, UserEnumDef>();

  // First pass: collect all library functions so exported functions can invoke private helpers in the same library
  for (const st of libAst) {
    if (st.kind === 'fn-decl') {
      allFns.set(st.name, { params: st.params, body: st.body, libFns: allFns, libImports: nestedLibs });
    }
  }
  for (const st of libAst) {
    if (st.kind === 'fn-decl' && (!hasExplicitExports || st.exported)) {
      const fn = allFns.get(st.name);
      if (fn) fns.set(st.name, fn);
    } else if (st.kind === 'type-decl' && (!hasExplicitExports || st.exported)) {
      types.set(st.name, { name: st.name, fields: st.fields });
    } else if (st.kind === 'enum-decl' && (!hasExplicitExports || st.exported)) {
      const ed = createUserEnumDef(st.name, st.members);
      enums.set(st.name, ed);
      if (!userEnums.has(st.name)) userEnums.set(st.name, ed);
    } else if (st.kind === 'method-decl' && (!hasExplicitExports || st.exported)) {
      registerUserMethod(userMethods, {
        name: st.name, receiverType: st.receiverType, params: st.params, body: st.body,
      });
    }
  }
  return { alias, name, fns, allFns, types, enums };
}

/** Validates and returns an imported library function or throws with source location context. */
export function resolveImportedFn(
  libs: ReadonlyMap<string, ImportedLibBundle>, alias: string, fn: string, loc: SrcLoc,
): UserFn | null {
  const lib = libs.get(alias);
  if (!lib) return null;
  const hit = lib.fns.get(fn);
  if (!hit) throw new ScriptFailure(`Library '${alias}' does not export function '${fn}()'`, loc.line, loc.col);
  return hit;
}
