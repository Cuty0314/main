export type DepotKind = 'central' | 'secondary'
export type Depot = { id: string; code: string; name: string; kind: DepotKind; sort_order: number }

export function DepotOverview({ depots, loading, error }: { depots: Depot[]; loading: boolean; error: string | null }) {
  if (loading) return <p className="muted" role="status">Cargando depósitos…</p>
  if (error) return <p className="form-error" role="alert">{error}</p>

  return (
    <section aria-labelledby="depots-heading">
      <div className="section-heading">
        <div><p className="eyebrow">Ubicaciones</p><h2 id="depots-heading">Depósitos</h2></div>
        <span className="count-pill">{depots.length} depósitos</span>
      </div>
      <p className="muted section-copy">El depósito central y los cinco depósitos secundarios quedan preparados para asignar responsables.</p>
      <div className="depot-grid">
        {depots.map((depot) => (
          <article className="depot-card" key={depot.id}>
            <span className={`depot-icon ${depot.kind}`} aria-hidden="true">{depot.kind === 'central' ? 'C' : 'S'}</span>
            <div><h3>{depot.name}</h3><p>{depot.code}</p></div>
            <span className="depot-kind">{depot.kind === 'central' ? 'Central' : 'Secundario'}</span>
          </article>
        ))}
      </div>
      {depots.length === 0 && <p className="empty-state">Todavía no hay depósitos cargados.</p>}
    </section>
  )
}
