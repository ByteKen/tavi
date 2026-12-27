import { useMemo, useState } from 'react';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { buildSessionLevelRows } from './structure-view-utils';
import type { DerivedStructureDto } from '@/lib/bridge/agent-client';
import type { MarketContextV2Snapshot } from '@/lib/bridge/agent-context-v2.types';
import type { SymbolSpec } from '@/lib/market/market.types';
import type { StructureLevelTone } from './structure-view-utils';

interface StructureLevelsCardProps {
  spec: SymbolSpec;
  st: DerivedStructureDto | null;
  v2: MarketContextV2Snapshot | null;
}

function toneTextClass(tone: StructureLevelTone): string {
  if (tone === 'bull') return 'text-bull-bright';
  if (tone === 'bear') return 'text-bear-bright';
  return 'text-ink-secondary';
}

export function StructureLevelsCard({ spec, st, v2 }: StructureLevelsCardProps) {
  const [levelsTab, setLevelsTab] = useState<'structure' | 'sessions'>('structure');
  const sessionRows = useMemo(
    () => buildSessionLevelRows(v2?.sessions, spec.precision),
    [v2?.sessions, spec.precision],
  );
  const activeTab = levelsTab === 'sessions' && sessionRows.length > 0 ? 'sessions' : 'structure';
  const prec = spec.precision;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
          Key Levels ({st?.recentSwings.length ?? 0} swings)
        </span>
        {sessionRows.length > 0 && (
          <div className="flex items-center rounded-[4px] border border-line bg-surface-deep p-0.5 font-num text-[8.5px]">
            {(['structure', 'sessions'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLevelsTab(tab)}
                className={cn(
                  'rounded-[3px] px-1.5 py-0.5 capitalize transition-colors duration-150 cursor-pointer',
                  activeTab === tab ? 'bg-active font-semibold text-ink' : 'text-ink-muted hover:text-ink-secondary',
                )}
              >
                {tab}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="divide-y divide-line-muted rounded-[6px] border border-line bg-surface-deep font-num text-[10px]">
        {activeTab === 'structure' ? (
          <>
            <LevelRow
              tag="PDH"
              tone="text-bull-bright"
              note={v2?.sessions?.pdhStatus ? `Prev Day High · ${v2.sessions.pdhStatus}` : 'Prev Day High'}
              price={st?.pdh ? formatPrice(st.pdh, prec) : '--'}
            />
            <LevelRow
              tag="PDL"
              tone="text-bear-bright"
              note={v2?.sessions?.pdlStatus ? `Prev Day Low · ${v2.sessions.pdlStatus}` : 'Prev Day Low'}
              price={st?.pdl ? formatPrice(st.pdl, prec) : '--'}
            />
            {v2?.structure ? (
              <>
                <LevelRow
                  tag="EXT"
                  tone={v2.structure.lastExternalEvent?.direction === 'UP' ? 'text-bull-bright' : 'text-bear-bright'}
                  note={v2.structure.lastExternalEvent
                    ? `${v2.structure.lastExternalEvent.kind} ${v2.structure.lastExternalEvent.direction} · ${v2.structure.lastExternalEvent.quality}`
                    : 'External Structure'}
                  price={v2.structure.lastExternalEvent ? formatPrice(v2.structure.lastExternalEvent.level, prec) : '--'}
                />
                <LevelRow
                  tag="INT"
                  tone={v2.structure.lastInternalEvent?.direction === 'UP' ? 'text-bull-bright' : 'text-bear-bright'}
                  note={v2.structure.lastInternalEvent
                    ? `${v2.structure.lastInternalEvent.kind} ${v2.structure.lastInternalEvent.direction} · ${v2.structure.lastInternalEvent.quality}`
                    : 'Internal Structure'}
                  price={v2.structure.lastInternalEvent ? formatPrice(v2.structure.lastInternalEvent.level, prec) : '--'}
                />
              </>
            ) : (
              <>
                <LevelRow
                  tag="BOS"
                  tone={st?.lastBos?.direction === 'UP' ? 'text-bull-bright' : 'text-bear-bright'}
                  note={st?.lastBos ? `Break ${st.lastBos.direction}` : 'Last BOS'}
                  price={st?.lastBos ? formatPrice(st.lastBos.level, prec) : '--'}
                />
                <LevelRow
                  tag="CHoCH"
                  tone={st?.lastChoch?.direction === 'UP' ? 'text-bull-bright' : 'text-bear-bright'}
                  note={st?.lastChoch ? `Shift ${st.lastChoch.direction}` : 'Last CHoCH'}
                  price={st?.lastChoch ? formatPrice(st.lastChoch.level, prec) : '--'}
                />
              </>
            )}
          </>
        ) : (
          sessionRows.map((row) => (
            <LevelRow key={row.id} tag={row.tag} tone={toneTextClass(row.tone)} note={row.note} price={row.priceText} />
          ))
        )}
      </div>
    </div>
  );
}

function LevelRow({ tag, tone, note, price }: { tag: string; tone: string; note: string; price: string }) {
  return (
    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
      <span className={cn('w-12 shrink-0 text-[9px] font-semibold', tone)}>{tag}</span>
      <span className="flex-1 truncate font-sans text-[10px] text-ink-secondary">{note}</span>
      <span className="shrink-0 text-ink">{price}</span>
    </div>
  );
}
