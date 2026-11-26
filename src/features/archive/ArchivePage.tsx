import { useCallback,useEffect,useState } from 'react'
import { supabase } from '../../lib/supabase'

type ArchivedRecord={source_date:string;archived_at:string;source_table:string;source_id:string;payload:Record<string,unknown>;total_count:number}
const argentinaDate=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=(type:string)=>parts.find(part=>part.type===type)?.value??'';return [get('year'),get('month'),get('day')].join('-')}
const minusYears=(value:string,years:number)=>{const [year,month,day]=value.split('-').map(Number);return [String(year-years).padStart(4,'0'),String(month).padStart(2,'0'),String(Math.min(day,28)).padStart(2,'0')].join('-')}
const displayTime=(value:string)=>new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(value))
const sources=['audit_events','inventory_audit_events','part_cost_history','part_units','stock_requests','stock_request_lines','inventory_operations','inventory_operation_units','purchase_replenishment_needs','supplier_quote_requests','supplier_quotes','supplier_orders','supplier_order_lines','supplier_receipts','supplier_receipt_lines','supplier_payables','supplier_payments']

export function ArchivePage({isAdmin}:{isAdmin:boolean}){
 const today=argentinaDate()
 const [from,setFrom]=useState(()=>minusYears(today,5))
 const [to,setTo]=useState(today)
 const [source,setSource]=useState('')
 const [search,setSearch]=useState('')
 const [records,setRecords]=useState<ArchivedRecord[]>([])
 const [offset,setOffset]=useState(0)
 const [hasMore,setHasMore]=useState(false)
 const [total,setTotal]=useState(0)
 const [loading,setLoading]=useState(false)
 const [error,setError]=useState('')
 const invalidRange=!from||!to||from>to||to>today

 const load=useCallback(async()=>{
  if(!supabase||!isAdmin||invalidRange)return
  setLoading(true);setError('')
  const {data,error:queryError}=await supabase.rpc('search_archive_records',{
   p_from:from,p_to:to,p_source_table:source||null,p_search:search.trim()||null,p_limit:101,p_offset:offset,
  })
  if(queryError){setError('No se pudo consultar el archivo. Verifica la migración y el período seleccionado.');setRecords([]);setHasMore(false);setTotal(0)}
  else{const rows=(data??[]) as ArchivedRecord[];setRecords(rows.slice(0,100));setHasMore(rows.length>100);setTotal(Number(rows[0]?.total_count??0))}
  setLoading(false)
 },[from,to,source,search,offset,isAdmin,invalidRange])
 useEffect(()=>{void load()},[load])

 if(!isAdmin)return <section><h2>Archivo histórico</h2><p className="muted">El acceso al archivo está reservado a administradores.</p></section>

 return <section aria-labelledby="archive-heading">
  <div className="section-heading"><div><p className="eyebrow">Retención y consulta histórica</p><h2 id="archive-heading">Archivo histórico</h2></div><span className="count-pill">{total.toLocaleString('es-AR')} registros</span></div>
  <p className="muted section-copy">Registros cerrados con más de cinco años. Se conservan en particiones PostgreSQL y pueden buscarse por tipo, código, proveedor o contenido.</p>
  <div className="panel archive-filters">
   <label>Desde<input type="date" max={today} value={from} onChange={e=>{setFrom(e.target.value);setOffset(0)}}/></label>
   <label>Hasta<input type="date" max={today} value={to} onChange={e=>{setTo(e.target.value);setOffset(0)}}/></label>
   <label>Tipo de registro<select value={source} onChange={e=>{setSource(e.target.value);setOffset(0)}}><option value="">Todos los tipos</option>{sources.map(value=><option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select></label>
   <label>Buscar<input maxLength={200} value={search} placeholder="Código, proveedor o detalle" onChange={e=>{setSearch(e.target.value);setOffset(0)}}/></label>
   <button className="secondary-button" disabled={loading||invalidRange} onClick={()=>void load()}>Consultar archivo</button>
  </div>
  {invalidRange&&<p className="form-error" role="alert">Selecciona un período válido, hasta la fecha actual de Argentina.</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  {loading&&<p className="muted" role="status">Consultando el archivo…</p>}
  {!loading&&records.length===0&&!error&&<p className="empty-state">No hay registros archivados para estos filtros.</p>}
  {!loading&&records.length>0&&<div className="panel archive-results"><div className="table-scroll"><table><thead><tr><th>Fecha del registro</th><th>Archivado</th><th>Tipo</th><th>Identificador</th><th>Contenido preservado</th></tr></thead><tbody>{records.map(row=><tr key={row.source_date+row.source_table+row.source_id}><td>{row.source_date}</td><td>{displayTime(row.archived_at)}</td><td>{row.source_table}</td><td>{row.source_id}</td><td><details><summary>Ver datos</summary><pre>{JSON.stringify(row.payload,null,2)}</pre></details></td></tr>)}</tbody></table></div></div>}
  <div className="archive-pagination"><button className="secondary-button" disabled={offset===0||loading} onClick={()=>setOffset(value=>Math.max(0,value-100))}>Anterior</button><span className="muted" role="status">Página {Math.floor(offset/100)+1}</span><button className="secondary-button" disabled={!hasMore||loading} onClick={()=>setOffset(value=>value+100)}>Siguiente</button></div>
 </section>
}
