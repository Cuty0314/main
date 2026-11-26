import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'

type Part = { id: string; internal_code: string; description: string; reference_cost: number; providers: { name: string; cuit: string } }
type Alert = { part_id: string; internal_code: string; description: string; available_after_pending: number }
type QuoteRequest = { id: string; part_id: string; requested_at: string; status: string; parts: { internal_code: string; description: string }; providers: { name: string }; supplier_quotes: { quoted_on: string; unit_cost: number; reference_note: string | null }[] }
type OrderLine = { id: string; part_id: string; quantity: number; unit_cost: number; parts: { internal_code: string; description: string } }
type Order = { id: string; order_number: number; status: string; providers: { name: string }; supplier_order_lines: OrderLine[] }
type Payable = { id: string; amount: number; paid_amount: number; providers: { name: string }; supplier_payments: { amount: number; method: string; paid_at: string; reference_note: string | null }[]; supplier_receipt_lines: { supplier_order_lines: { parts: { internal_code: string } } } }
type DraftLine = { part_id: string; quantity: number }
const money = (value: number) => '$' + Number(value).toLocaleString('es-AR', { minimumFractionDigits: 2 })

export function PurchasingPage({ isAdmin, isCentralResponsible }: { isAdmin: boolean; isCentralResponsible: boolean }) {
  const [parts,setParts]=useState<Part[]>([]); const [alerts,setAlerts]=useState<Alert[]>([])
  const [quotes,setQuotes]=useState<QuoteRequest[]>([]); const [orders,setOrders]=useState<Order[]>([]); const [payables,setPayables]=useState<Payable[]>([])
  const [draftLines,setDraftLines]=useState<DraftLine[]>([]); const [draftPart,setDraftPart]=useState(''); const [draftQty,setDraftQty]=useState(1)
  const [quote,setQuote]=useState<Record<string,{date:string;cost:string;note:string}>>({})
  const [receipt,setReceipt]=useState<Record<string,{qty:string;serials:string}>>({})
  const [payment,setPayment]=useState<Record<string,{amount:string;method:string;note:string}>>({})
  const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [message,setMessage]=useState('')
  const canManage=isCentralResponsible

  const load=useCallback(async()=>{
    if(!supabase)return
    const [p,a,q,o,ap]=await Promise.all([
      supabase.from('parts').select('id,internal_code,description,reference_cost,providers(name,cuit)').order('internal_code'),
      supabase.rpc('get_central_reorder_alerts'),
      supabase.from('supplier_quote_requests').select('id,part_id,requested_at,status,parts(internal_code,description),providers(name),supplier_quotes(quoted_on,unit_cost,reference_note)').order('requested_at',{ascending:false}).limit(100),
      supabase.from('supplier_orders').select('id,order_number,status,providers(name),supplier_order_lines(id,part_id,quantity,unit_cost,parts(internal_code,description))').order('created_at',{ascending:false}).limit(100),
      supabase.from('supplier_payables').select('id,amount,paid_amount,providers(name),supplier_payments(amount,method,paid_at,reference_note),supplier_receipt_lines(supplier_order_lines(parts(internal_code)))').order('created_at',{ascending:false}).limit(100),
    ])
    if(p.error||a.error||q.error||o.error||ap.error){setError('No se pudo cargar compras. Confirma que la migración esté aplicada y vuelve a intentar.');return}
    setError('')
    setParts((p.data??[]) as unknown as Part[]); setAlerts((a.data??[]) as Alert[])
    setQuotes((q.data??[]) as unknown as QuoteRequest[]); setOrders((o.data??[]) as unknown as Order[])
    setPayables((ap.data??[]) as unknown as Payable[])
  },[])
  useEffect(()=>{void load()},[load])

  async function call(name:string,args:Record<string,unknown>,success:string){
    if(!supabase)return
    setBusy(true);setError('');setMessage('')
    const {error:rpcError}=await supabase.rpc(name,args as never)
    if(rpcError)setError('No se pudo completar la operación. Revisa los datos, el estado y los permisos.')
    else{setMessage(success);await load()}
    setBusy(false)
  }
  async function requestQuote(partId:string){
    if(!supabase)return
    setBusy(true);setError('');setMessage('')
    const {error:rpcError}=await supabase.rpc('create_supplier_quote_request',{p_part_id:partId})
    if(rpcError)setError('No se pudo registrar la solicitud de presupuesto.')
    else{setMessage('Solicitud de presupuesto registrada.');await load()}
    setBusy(false)
  }
  function submitQuote(event:FormEvent<HTMLFormElement>,item:QuoteRequest){
    event.preventDefault();const v=quote[item.id]
    if(!v?.date||v.cost==='')return
    void call('record_supplier_quote',{p_quote_request_id:item.id,p_quoted_on:v.date,p_unit_cost:Number(v.cost),p_reference_note:v.note||null},'Presupuesto guardado y costo de referencia actualizado.')
  }
  function addLine(){
    if(!draftPart||!Number.isSafeInteger(draftQty)||draftQty<1||draftLines.some(x=>x.part_id===draftPart))return
    setDraftLines(lines=>[...lines,{part_id:draftPart,quantity:draftQty}]);setDraftPart('');setDraftQty(1)
  }
  async function createOrder(){
    if(!supabase||!draftLines.length)return
    setBusy(true);setError('');setMessage('')
    const {error:rpcError}=await supabase.rpc('create_supplier_order',{p_lines:draftLines})
    if(rpcError)setError('No se pudo crear el pedido. Todas sus líneas deben corresponder al mismo proveedor.')
    else{setMessage('Pedido creado y enviado a aprobación administrativa.');setDraftLines([]);await load()}
    setBusy(false)
  }
  function receiveLine(event:FormEvent<HTMLFormElement>,line:OrderLine){
    event.preventDefault();const v=receipt[line.id];if(!v||!supabase)return
    const serials=v.serials.split(/\r?\n|,/).map(x=>x.trim()).filter(Boolean)
    if(serials.length!==Number(v.qty)){setError('Ingresa un número de serie o “sin número de serie” por cada unidad, uno por línea.');return}
    setBusy(true);setError('');setMessage('')
    void supabase.rpc('receive_supplier_order_line',{p_order_line_id:line.id,p_quantity:Number(v.qty),p_serial_numbers:serials}).then(async({error:rpcError})=>{
      if(rpcError)setError('No se registró la recepción. Verifica cantidades, series y permisos.')
      else{setMessage('Recepción registrada en el depósito central; se generó la cuenta por pagar.');await load()}
      setBusy(false)
    })
  }
  function submitPayment(event:FormEvent<HTMLFormElement>,item:Payable){
    event.preventDefault();const v=payment[item.id];if(!v)return
    void call('record_supplier_payment',{p_payable_id:item.id,p_amount:Number(v.amount),p_method:v.method,p_reference_note:v.note||null},'Pago registrado; se actualizó el saldo pendiente.')
  }
  if(!isAdmin&&!canManage)return <section><h2>Compras a proveedores</h2><p className="muted">Acceso disponible para el responsable del depósito central y administradores.</p></section>

  return <section aria-labelledby="purchasing-heading">
    <div className="section-heading"><div><p className="eyebrow">Proveedores y abastecimiento</p><h2 id="purchasing-heading">Compras a proveedores</h2></div><span className="count-pill">{orders.length} pedidos</span></div>
    <p className="muted section-copy">Las respuestas actualizan el costo por unidad. Cada recepción parcial ingresa unidades en el depósito central y registra una cuenta por pagar informativa.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status" className="empty-state">{message}</p>}
    <div className="panel request-queue"><div className="section-heading"><div><h3>Alertas para solicitar presupuestos</h3><p className="muted">Disponibilidad del central luego de solicitudes pendientes.</p></div><span className="count-pill">{alerts.length}</span></div>
      {!alerts.length?<p className="empty-state">No hay alertas activas.</p>:<div className="table-scroll"><table><thead><tr><th>Repuesto</th><th>Disponible</th><th>Proveedor</th><th></th></tr></thead><tbody>{alerts.map(a=>{const p=parts.find(x=>x.id===a.part_id);return <tr key={a.part_id}><td><strong>{a.internal_code}</strong><span className="table-subtitle">{a.description}</span></td><td>{a.available_after_pending}</td><td>{p?.providers.name} · CUIT {p?.providers.cuit}</td><td>{canManage?<button className="text-button" disabled={busy} onClick={()=>void requestQuote(a.part_id)}>Registrar solicitud</button>:'—'}</td></tr>})}</tbody></table></div>}
    </div>
    <div className="panel request-queue"><div className="section-heading"><div><h3>Solicitudes y respuestas de presupuestos</h3><p className="muted">Proveedor, fecha, costo unitario y referencia u observación.</p></div></div>
      {!quotes.length?<p className="empty-state">Todavía no hay solicitudes.</p>:<div className="table-scroll"><table><thead><tr><th>Repuesto / proveedor</th><th>Respuesta</th></tr></thead><tbody>{quotes.map(q=><tr key={q.id}><td>{q.parts.internal_code} · {q.parts.description}<span className="table-subtitle">{q.providers.name}</span></td><td>{q.status==='pending'&&canManage?<form className="quote-form" onSubmit={e=>submitQuote(e,q)}><label>Fecha<input type="date" required value={quote[q.id]?.date??''} onChange={e=>setQuote(s=>({...s,[q.id]:{date:e.target.value,cost:s[q.id]?.cost??'',note:s[q.id]?.note??''}}))}/></label><label>Costo unitario<input type="number" min="0" step="0.01" required value={quote[q.id]?.cost??''} onChange={e=>setQuote(s=>({...s,[q.id]:{date:s[q.id]?.date??'',cost:e.target.value,note:s[q.id]?.note??''}}))}/></label><label>Referencia u observación<input maxLength={1000} value={quote[q.id]?.note??''} onChange={e=>setQuote(s=>({...s,[q.id]:{date:s[q.id]?.date??'',cost:s[q.id]?.cost??'',note:e.target.value}}))}/></label><button className="primary-button" disabled={busy}>Registrar respuesta</button></form>:<div>{q.status==='quoted'?q.supplier_quotes.map(item=><div key={item.quoted_on}>{item.quoted_on} · {money(Number(item.unit_cost))}{item.reference_note ? ' · '+item.reference_note : ''}</div>):'Pendiente de respuesta'}</div>}</td></tr>)}</tbody></table></div>}
    </div>
    <div className="management-grid"><div className="panel form-stack"><div><h3>Preparar pedido</h3><p className="muted">Agrega una o varias líneas del mismo proveedor. Usa el costo de referencia vigente.</p></div>{canManage&&<><label>Repuesto<select value={draftPart} onChange={e=>setDraftPart(e.target.value)}><option value="">Seleccionar repuesto</option>{parts.filter(p=>!draftLines.some(l=>l.part_id===p.id)).map(p=><option key={p.id} value={p.id}>{p.internal_code} · {p.description} · {p.providers.name}</option>)}</select></label><label>Cantidad<input type="number" min="1" step="1" value={draftQty} onChange={e=>setDraftQty(Number(e.target.value))}/></label><button className="secondary-button" type="button" disabled={!draftPart||draftQty<1} onClick={addLine}>Agregar línea</button><ul>{draftLines.map(l=><li key={l.part_id}>{parts.find(p=>p.id===l.part_id)?.internal_code}: {l.quantity} <button type="button" className="text-button" onClick={()=>setDraftLines(xs=>xs.filter(x=>x.part_id!==l.part_id))}>Quitar</button></li>)}</ul><button className="primary-button" disabled={busy||!draftLines.length} onClick={()=>void createOrder()}>Enviar a aprobación</button></>}</div>
    <div className="panel request-queue"><h3>Pedidos y recepciones</h3>{!orders.length?<p className="empty-state">Todavía no hay pedidos.</p>:<div className="table-scroll"><table><thead><tr><th>Pedido / proveedor</th><th>Líneas</th><th>Estado / acción</th></tr></thead><tbody>{orders.map(o=><tr key={o.id}><td>#{o.order_number}<span className="table-subtitle">{o.providers.name}</span></td><td>{o.supplier_order_lines.map(l=><div className="supplier-line" key={l.id}><strong>{l.parts.internal_code}: {l.quantity} × {money(Number(l.unit_cost))}</strong>{canManage&&(o.status==='approved'||o.status==='partially_received')&&<form className="receipt-form" onSubmit={e=>receiveLine(e,l)}><input type="number" min="1" max={l.quantity} step="1" required aria-label="Cantidad recibida" placeholder="Cantidad recibida" value={receipt[l.id]?.qty??''} onChange={e=>setReceipt(s=>({...s,[l.id]:{qty:e.target.value,serials:s[l.id]?.serials??''}}))}/><textarea required aria-label="Números de serie" placeholder="Una serie por línea; o sin número de serie" value={receipt[l.id]?.serials??''} onChange={e=>setReceipt(s=>({...s,[l.id]:{qty:s[l.id]?.qty??'',serials:e.target.value}}))}/><button className="text-button" disabled={busy}>Registrar recepción</button></form>}</div>)}</td><td>{o.status==='pending_approval'?<>{isAdmin&&<button className="text-button" disabled={busy} onClick={()=>void call('admin_approve_supplier_order',{p_order_id:o.id},'Pedido aprobado.')}>Aprobar pedido</button>}<span className="table-subtitle">Pendiente de aprobación</span></>:o.status==='partially_received'?'Recibido parcialmente':o.status==='received'?'Recibido':'Aprobado'}</td></tr>)}</tbody></table></div>}</div></div>
    <div className="panel request-queue"><h3>Cuentas por pagar y pagos</h3><p className="muted">Registro informativo por cada entrega; se admiten pagos parciales.</p>{!payables.length?<p className="empty-state">No hay entregas pendientes de pago.</p>:<div className="table-scroll"><table><thead><tr><th>Proveedor / repuesto</th><th>Importe</th><th>Pagado</th><th>Saldo</th><th>Registrar pago</th></tr></thead><tbody>{payables.map(p=>{const due=Number(p.amount)-Number(p.paid_amount);return <tr key={p.id}><td>{p.providers.name}<span className="table-subtitle">{p.supplier_receipt_lines.supplier_order_lines.parts.internal_code}</span></td><td>{money(Number(p.amount))}</td><td>{money(Number(p.paid_amount))}<details><summary>Ver pagos</summary>{p.supplier_payments.map((entry,index)=><span className='table-subtitle' key={index}>{entry.paid_at.slice(0,10)} · {money(Number(entry.amount))} · {entry.method}{entry.reference_note ? ' · '+entry.reference_note : ''}</span>)}</details></td><td>{money(due)}</td><td>{due>0&&canManage?<form className="payment-form" onSubmit={e=>submitPayment(e,p)}><input type="number" min="0.01" max={due} step="0.01" required aria-label="Importe del pago" placeholder="Importe" value={payment[p.id]?.amount??''} onChange={e=>setPayment(s=>({...s,[p.id]:{amount:e.target.value,method:s[p.id]?.method??'transferencia',note:s[p.id]?.note??''}}))}/><select aria-label="Medio de pago" value={payment[p.id]?.method??'transferencia'} onChange={e=>setPayment(s=>({...s,[p.id]:{amount:s[p.id]?.amount??'',method:e.target.value,note:s[p.id]?.note??''}}))}><option value="cheque">Cheque</option><option value="transferencia">Transferencia</option><option value="tarjeta_credito">Tarjeta de crédito</option><option value="efectivo">Efectivo</option></select><input placeholder="Referencia opcional" value={payment[p.id]?.note??''} onChange={e=>setPayment(s=>({...s,[p.id]:{amount:s[p.id]?.amount??'',method:s[p.id]?.method??'transferencia',note:e.target.value}}))}/><button className="text-button" disabled={busy}>Registrar pago</button></form>:'—'}</td></tr>})}</tbody></table></div>}</div>
  </section>
}
