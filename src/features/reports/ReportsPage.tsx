import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { Depot } from '../depots/DepotOverview'

type ReportTab='consumption'|'valuation'|'audit'
type ConsumptionRow={depot_id:string;depot_name:string;part_id:string;internal_code:string;manufacturer_code:string;description:string;consumed_quantity:number;weighted_unit_cost:number;total_value:number}
type ValuationRow={depot_id:string;depot_name:string;part_id:string;internal_code:string;manufacturer_code:string;description:string;quantity:number;unit_cost:number;total_value:number}
type AuditRow={source:string;event_id:string;actor_name:string;event_type:string;entity_table:string;entity_id:string;details:Record<string,unknown>;occurred_at:string}
const argentinaToday=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const part=(type:string)=>parts.find(value=>value.type===type)?.value??'';return [part('year'),part('month'),part('day')].join('-')}
const monthStart=(value:string)=>value.slice(0,8)+'01'
const money=(value:number)=>'$'+Number(value).toLocaleString('es-AR',{minimumFractionDigits:2})
const timestamp=(value:string)=>new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(value))

export function ReportsPage({depots,isAdmin,userDepotId}:{depots:Depot[];isAdmin:boolean;userDepotId:string|null}){
 const today=argentinaToday()
 const [tab,setTab]=useState<ReportTab>('consumption')
 const [from,setFrom]=useState(monthStart(today))
 const [to,setTo]=useState(today)
 const [depotFilter,setDepotFilter]=useState('')
 const [consumption,setConsumption]=useState<ConsumptionRow[]>([])
 const [valuation,setValuation]=useState<ValuationRow[]>([])
 const [audit,setAudit]=useState<AuditRow[]>([])
 const [auditOffset,setAuditOffset]=useState(0)
 const [auditHasMore,setAuditHasMore]=useState(false)
 const [loading,setLoading]=useState(false)
 const [error,setError]=useState('')

 const allowedDepots=useMemo(()=>isAdmin?depots:depots.filter(depot=>depot.id===userDepotId),[depots,isAdmin,userDepotId])
 const load=useCallback(async()=>{
  if(!supabase)return
  setLoading(true);setError('')
  const p_depot_id=isAdmin?(depotFilter||null):userDepotId
  if(tab==='consumption'){
   const {data,error:queryError}=await supabase.rpc('get_consumption_report',{p_from:from,p_to:to,p_depot_id})
   if(queryError)setError('No se pudo cargar el consumo. Verifica las fechas y permisos.')
   else setConsumption((data??[]) as ConsumptionRow[])
  }else if(tab==='valuation'){
   const {data,error:queryError}=await supabase.rpc('get_stock_valuation_report',{p_depot_id})
   if(queryError)setError('No se pudo cargar la valoración de existencias.')
   else setValuation((data??[]) as ValuationRow[])
  }else if(isAdmin){
   const {data,error:queryError}=await supabase.rpc('get_audit_timeline',{p_from:from,p_to:to,p_limit:101,p_offset:auditOffset})
   if(queryError)setError('No se pudo cargar la auditoría.')
   else{setAudit((data??[]).slice(0,100) as AuditRow[]);setAuditHasMore((data??[]).length>100)}
  }
  setLoading(false)
 },[tab,from,to,depotFilter,isAdmin,userDepotId,auditOffset])
 useEffect(()=>{void load()},[load])

 const invalidRange=!from||!to||from>to||to>today
 const totalConsumption=consumption.reduce((sum,row)=>sum+Number(row.consumed_quantity),0)
 const totalConsumptionValue=consumption.reduce((sum,row)=>sum+Number(row.total_value),0)
 const totalStockValue=valuation.reduce((sum,row)=>sum+Number(row.total_value),0)

 return <section aria-labelledby="reports-heading">
  <div className="section-heading"><div><p className="eyebrow">Seguimiento y control</p><h2 id="reports-heading">Informes y auditoría</h2></div></div>
  <p className="muted section-copy">Consumo por depósito, valoración de existencias al costo de referencia vigente y eventos administrativos y operativos.</p>
  <div className="report-tabs" role="tablist" aria-label="Informes">
   <button className={tab==='consumption'?'nav-item selected':'nav-item'} role="tab" aria-selected={tab==='consumption'} onClick={()=>setTab('consumption')}>Consumo</button>
   <button className={tab==='valuation'?'nav-item selected':'nav-item'} role="tab" aria-selected={tab==='valuation'} onClick={()=>setTab('valuation')}>Valoración</button>
   {isAdmin&&<button className={tab==='audit'?'nav-item selected':'nav-item'} role="tab" aria-selected={tab==='audit'} onClick={()=>setTab('audit')}>Auditoría</button>}
  </div>
  <div className="panel report-filters">
   {tab!=='valuation'&&<><label>Desde<input type="date" max={today} value={from} onChange={e=>{setFrom(e.target.value);setAuditOffset(0)}}/></label><label>Hasta<input type="date" max={today} value={to} onChange={e=>{setTo(e.target.value);setAuditOffset(0)}}/></label></>}
   {tab!=='audit'&&<label>Depósito<select value={isAdmin?depotFilter:userDepotId??''} disabled={!isAdmin} onChange={e=>setDepotFilter(e.target.value)}><option value="">Todos los depósitos</option>{allowedDepots.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
   <button className="secondary-button" disabled={loading||(tab!=='valuation'&&invalidRange)} onClick={()=>void load()}>Actualizar informe</button>
  </div>
  {error&&<p className="form-error" role="alert">{error}</p>}
  {loading&&<p className="muted" role="status">Cargando informe…</p>}
  {!loading&&tab==='consumption'&&<div className="panel report-panel"><div className="section-heading"><div><h3>Consumo aprobado</h3><p className="muted">Período {from} a {to}; importe calculado con el costo vigente al aprobar cada extracción.</p></div><span className="count-pill">{totalConsumption} unidades · {money(totalConsumptionValue)}</span></div>
   {consumption.length===0?<p className="empty-state">No hay extracciones aprobadas en este período.</p>:<div className="table-scroll"><table><thead><tr><th>Depósito</th><th>Repuesto</th><th>Cantidad</th><th>Costo promedio</th><th>Valor consumido</th></tr></thead><tbody>{consumption.map(row=><tr key={row.depot_id+row.part_id}><td>{row.depot_name}</td><td><strong>{row.internal_code} · {row.manufacturer_code}</strong><span className="table-subtitle">{row.description}</span></td><td>{row.consumed_quantity}</td><td>{money(Number(row.weighted_unit_cost))}</td><td>{money(Number(row.total_value))}</td></tr>)}</tbody></table></div>}
  </div>}
  {!loading&&tab==='valuation'&&<div className="panel report-panel"><div className="section-heading"><div><h3>Valoración actual de existencias</h3><p className="muted">Cantidad disponible en cada depósito multiplicada por el costo unitario de referencia actual.</p></div><span className="count-pill">{money(totalStockValue)}</span></div>
   {valuation.length===0?<p className="empty-state">No hay existencias para valorar.</p>:<div className="table-scroll"><table><thead><tr><th>Depósito</th><th>Repuesto</th><th>Unidades</th><th>Costo unitario</th><th>Valor total</th></tr></thead><tbody>{valuation.map(row=><tr key={row.depot_id+row.part_id}><td>{row.depot_name}</td><td><strong>{row.internal_code} · {row.manufacturer_code}</strong><span className="table-subtitle">{row.description}</span></td><td>{row.quantity}</td><td>{money(Number(row.unit_cost))}</td><td>{money(Number(row.total_value))}</td></tr>)}</tbody></table></div>}
  </div>}
  {!loading&&tab==='audit'&&isAdmin&&<div className="panel report-panel"><div className="section-heading"><div><h3>Eventos de auditoría</h3><p className="muted">Eventos de identidad, inventario, compras, recepciones y pagos.</p></div><span className="count-pill">{audit.length} eventos</span></div>
   {audit.length===0?<p className="empty-state">No hay eventos en este período.</p>:<div className="table-scroll"><table><thead><tr><th>Fecha y hora (GMT-3)</th><th>Actor</th><th>Origen</th><th>Evento</th><th>Registro</th><th>Detalle</th></tr></thead><tbody>{audit.map(row=><tr key={row.source+row.event_id}><td>{timestamp(row.occurred_at)}</td><td>{row.actor_name}</td><td>{row.source}</td><td>{row.event_type}</td><td>{row.entity_table} · {row.entity_id}</td><td><code>{JSON.stringify(row.details)}</code></td></tr>)}</tbody></table></div>}
  </div>}
  {tab==='audit'&&isAdmin&&<div className='audit-pagination'><button className='secondary-button' disabled={auditOffset===0||loading} onClick={()=>setAuditOffset(value=>Math.max(0,value-100))}>Anterior</button><span className='muted' role='status'>Página {Math.floor(auditOffset/100)+1}</span><button className='secondary-button' disabled={!auditHasMore||loading} onClick={()=>setAuditOffset(value=>value+100)}>Siguiente</button></div>}
 </section>
}
