import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';

const MAX_RENDERED = 200;

interface SearchPanelProps {
  onHighlightedCellsChange: (cells: Set<string>) => void;
}

export function SearchPanel({ onHighlightedCellsChange }: SearchPanelProps) {
  const { state } = useAppContext();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const trimmed = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!trimmed) return [];
    return state.systems
      .filter((s) => s.name.toLowerCase().includes(trimmed))
      .sort((a, b) => {
        if (a.isUserAdded !== b.isUserAdded) return a.isUserAdded ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  }, [state.systems, trimmed]);

  const highlightedCells = useMemo(() => {
    const set = new Set<string>();
    for (const s of matches) {
      set.add(`${s.gridCoordinate.col}-${s.gridCoordinate.row}`);
    }
    return set;
  }, [matches]);

  useEffect(() => {
    onHighlightedCellsChange(highlightedCells);
  }, [highlightedCells, onHighlightedCellsChange]);

  const visible = matches.slice(0, MAX_RENDERED);
  const overflow = Math.max(0, matches.length - visible.length);
  const countLabel = `${matches.length} ${matches.length === 1 ? 'MATCH' : 'MATCHES'}`;

  return (
    <aside className="panel panel--search">
      <div className="panel__header panel__header--search">
        <input
          className="panel__search-input"
          type="search"
          placeholder="SEARCH SYSTEMS…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search systems by name"
        />
        {trimmed !== '' && <span className="panel__count">{countLabel}</span>}
      </div>

      {trimmed === '' ? (
        <div className="panel__empty">
          <svg width="40" height="40" viewBox="0 0 40 40" fill="none" style={{ opacity: 0.22 }}>
            <circle cx="17" cy="17" r="10" stroke="var(--muted)" strokeWidth="1.5" />
            <line x1="25" y1="25" x2="34" y2="34" stroke="var(--muted)" strokeWidth="1.5" />
          </svg>
          <div className="panel__empty-title">SEARCH SYSTEMS</div>
          <div className="panel__empty-sub">TYPE A NAME ABOVE</div>
        </div>
      ) : matches.length === 0 ? (
        <div className="panel__empty">
          <div className="panel__empty-title">NO MATCHES</div>
          <div className="panel__empty-sub">TRY ANOTHER NAME</div>
        </div>
      ) : (
        <div className="panel__list">
          {visible.map((system) => {
            const meta = system.sector
              ? `${system.sector} \u00B7 ${system.region}`
              : system.region;
            const gridRef = `${system.gridCoordinate.col}-${String(
              system.gridCoordinate.row
            ).padStart(2, '0')}`;

            return (
              <div
                key={system.id}
                className="panel__row"
                onClick={() => navigate(`/systems/${system.id}`)}
              >
                <div className="panel__row-info">
                  <div className="panel__row-name">{system.name}</div>
                  <div className="panel__row-meta">
                    {gridRef} · {meta}
                  </div>
                </div>
                <span
                  className={`panel__badge panel__badge--${
                    system.isUserAdded ? 'added' : 'canon'
                  }`}
                >
                  {system.isUserAdded ? 'ADDED' : 'CANON'}
                </span>
              </div>
            );
          })}
          {overflow > 0 && (
            <div className="panel__overflow">…AND {overflow} MORE</div>
          )}
        </div>
      )}
    </aside>
  );
}
