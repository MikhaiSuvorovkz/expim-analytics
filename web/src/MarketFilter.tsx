import { useState } from 'react'
import type { Market } from '../../shared/contracts'

type Props = { markets: Market[]; selected?: Market[]; apply: (selection?: Market[]) => void }

export function MarketFilter({ markets, selected, apply }: Props) {
  const [draft, setDraft] = useState(selected ?? markets)
  const all = draft.length === markets.length
  return <div id="market-checklist">
    <fieldset aria-label="Выбор площадок">
      <label className="check-all">
        <input type="checkbox" checked={all} ref={el => { if (el) el.indeterminate = !all && draft.length > 0 }}
          onChange={() => setDraft(all ? [] : markets)}/>Все площадки
      </label>
      <div className="market-options">{markets.map(m =>
        <label key={m}><input type="checkbox" checked={draft.includes(m)}
          onChange={e => setDraft(e.target.checked ? [...draft, m] : draft.filter(name => name !== m))}/>
          <span>{m}</span></label>)}</div>
    </fieldset>
    <div className="actions"><span className="muted">{draft.length} из {markets.length}</span>
      <button className="primary" disabled={!draft.length} onClick={() => apply(all ? undefined : draft)}>Применить</button>
    </div>
  </div>
}
