import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import JsBarcode from 'jsbarcode'
import { readSheet } from 'read-excel-file/browser'
import { supabase } from '../../lib/supabase'
import { RequestWorkflowPanel } from './RequestWorkflowPanel'

type Depot = { id: string; name: string; code: string; kind: 'central' | 'secondary' }
type RequestLine = { id: string; part_id: string; quantity: number; fulfilled_quantity: number; approved_at: string | null; parts: { internal_code: string; description: string } | null }
type RequestSummary = { id: string; request_number: number; status: string; submitted_at: string; destination_depot_id: string; stock_request_lines: RequestLine[] }
type PurchaseNeed = { id: string; part_id: string; request_line_id: string; quantity: number; status: string; parts: { internal_code: string; description: string } | null }
type InventoryOperation = { id: string; operation_number: number; kind: string; status: string; part_id: string; source_depot_id: string | null; destination_depot_id: string | null; request_line_id: string | null; quantity: number; created_by: string; administrator_approved_at: string | null; responsible_approved_at: string | null; created_at: string }
type Unit = { id: string; part_id: string; depot_id: string; serial_number: string; barcode_value: string; reserved_for_request_line: string | null; reserved_for_operation: string | null }
type Part = { id: string; manufacturer_code: string; internal_code: string; description: string; category: string; brand: string; model: string; reference_cost: number; providers: { name: string; cuit: string } }
type ImportRow = { manufacturer_code: string; description: string; serial_number: string; category: string; barcode_value: string; internal_code: string; provider_cuit: string; provider_name: string; brand: string; model: string; reference_cost: string; rowNumber: number; errors: string[] }

function BarcodeLabel({ value }: { value: string }) {
  const element = useRef<SVGSVGElement>(null)
  useEffect(() => { if (element.current) JsBarcode(element.current, value, { format: 'CODE128', height: 38, displayValue: true, fontSize: 11, margin: 4 }) }, [value])
  return <svg ref={element} aria-label={`Código de barras ${value}`} />
}
const headers = ['Código de parte del fabricante', 'Descripción', 'Número de serie', 'Categoría', 'Código de barras del número de serie', 'Código interno', 'CUIT del proveedor', 'Nombre del proveedor', 'Marca', 'Modelo', 'Costo de referencia']
const headerKeys: (keyof Omit<ImportRow, 'rowNumber' | 'errors'>)[] = ['manufacturer_code', 'description', 'serial_number', 'category', 'barcode_value', 'internal_code', 'provider_cuit', 'provider_name', 'brand', 'model', 'reference_cost']
const normalize = (value: unknown) => String(value ?? '').trim()

export function checkRows(rows: ImportRow[], existingParts: Part[] = []) {
  const seenManufacturer = new Map<string, { internal: string; cuit: string; cost: string }>()
  const seenInternal = new Map<string, string>()
  return rows.map((row) => {
    const errors: string[] = []
    const manufacturer = row.manufacturer_code.trim()
    const internal = row.internal_code.trim()
    if (!manufacturer) errors.push('Falta el código de parte del fabricante.')
    if (!internal) errors.push('Falta el código interno.')
    if (!row.description.trim()) errors.push('Falta la descripción.')
    if (!row.category.trim()) errors.push('Falta la categoría.')
    if (!row.brand.trim()) errors.push('Falta la marca.')
    if (!row.model.trim()) errors.push('Falta el modelo.')
    if (!/^\d{11}$/.test(row.provider_cuit.replace(/\D/g, ''))) errors.push('El CUIT debe contener 11 dígitos.')
    if (!row.provider_name.trim()) errors.push('Falta el nombre del proveedor.')
    const cost = Number(row.reference_cost.replace(',', '.'))
    if (!row.reference_cost.trim() || !Number.isFinite(cost) || cost < 0) errors.push('El costo debe ser un número igual o mayor que cero.')
    if (row.barcode_value.trim()) errors.push('Deja vacío el código de barras; lo genera la aplicación.')
    const cuit = row.provider_cuit.replace(/\D/g, '')
    const costText = String(Number(row.reference_cost.replace(',', '.')))
    const priorRows = manufacturer ? seenManufacturer.get(manufacturer) : undefined
    if (priorRows && priorRows.internal !== internal) errors.push('El código del fabricante aparece con códigos internos distintos.')
    if (priorRows && priorRows.cuit !== cuit) errors.push('Un repuesto no puede asociarse a varios proveedores.')
    if (priorRows && priorRows.cost !== costText) errors.push('El costo debe coincidir en todas las filas de un mismo repuesto.')
    if (manufacturer) seenManufacturer.set(manufacturer, { internal, cuit, cost: costText })
    const existing = existingParts.find((part) => part.manufacturer_code === manufacturer)
    if (existing && existing.internal_code !== internal) errors.push('Ese código del fabricante ya existe con otro código interno.')
    if (existing && existing.providers?.cuit.replace(/\D/g, '') !== cuit) errors.push('Ese repuesto ya está asociado a otro proveedor.')
    if (internal && existingParts.some((part) => part.internal_code === internal && part.manufacturer_code !== manufacturer)) errors.push('Ese código interno ya está asignado a otro repuesto.')
    if (internal && seenInternal.has(internal) && seenInternal.get(internal) !== manufacturer) errors.push('El código interno está repetido para otro repuesto.')
    if (internal) seenInternal.set(internal, manufacturer)
    return { ...row, errors }
  })
}

export function parseRows(matrix: unknown[][]) {
  const first = (matrix[0] ?? []).map(normalize)
  const positions = headers.map((header) => first.findIndex((value) => value.toLocaleLowerCase() === header.toLocaleLowerCase()))
  if (positions.some((position) => position < 0)) throw new Error(`El Excel debe incluir estos encabezados: ${headers.join(' · ')}`)
  const rows = matrix.slice(1).map((values, index) => {
    const row = Object.fromEntries(headerKeys.map((key, col) => [key, normalize(values[positions[col]])])) as Omit<ImportRow, 'rowNumber' | 'errors'>
    return { ...row, serial_number: row.serial_number || 'sin número de serie', rowNumber: index + 2, errors: [] }
  }).filter((row) => Object.values(row).some((value) => typeof value === 'string' && value.trim()))
  if (rows.length === 0) throw new Error('El archivo no contiene filas para importar.')
  return checkRows(rows)
}

export function InventoryPage({ depots, userId, isAdmin, isResponsible }: { depots: Depot[]; userId: string; isAdmin: boolean; isResponsible: boolean }) {
  const [parts, setParts] = useState<Part[]>([])
  const [requests, setRequests] = useState<RequestSummary[]>([])
  const [operations, setOperations] = useState<InventoryOperation[]>([])
  const [purchaseNeeds, setPurchaseNeeds] = useState<PurchaseNeed[]>([])
  const [assignedDepotId, setAssignedDepotId] = useState<string | null>(null)
  const [units, setUnits] = useState<Unit[]>([])
  const [reorderAlerts, setReorderAlerts] = useState<{ part_id: string; internal_code: string; description: string; available_after_pending: number }[]>([])
  const [unitCounts, setUnitCounts] = useState<Record<string, Record<string, number>>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [importRows, setImportRows] = useState<ImportRow[]>([])
  const [importDepot, setImportDepot] = useState('')
  const [importMessage, setImportMessage] = useState('')
  const [requestPart, setRequestPart] = useState('')
  const [requestQuantity, setRequestQuantity] = useState(1)
  const [requestDepot, setRequestDepot] = useState('')
  const [extractionPart, setExtractionPart] = useState('')
  const [extractionQuantity, setExtractionQuantity] = useState(1)
  const [actionMessage, setActionMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!supabase) return
    setLoading(true); setError(null)
    const [{ data: partRows, error: partError }, { data: units, error: unitsError }, { data: counts, error: countsError }, { data: assignment }, { data: alertRows }, { data: requestRows, error: requestsError }, { data: operationRows, error: operationsError }, { data: needRows, error: needsError }] = await Promise.all([
      supabase.from('parts').select('id,manufacturer_code,internal_code,description,category,brand,model,reference_cost,providers(name,cuit)').order('manufacturer_code'),
      supabase.from('part_units').select('id,part_id,depot_id,serial_number,barcode_value,reserved_for_request_line,reserved_for_operation').not('depot_id', 'is', null),
      supabase.rpc('get_inventory_counts'),
      supabase.from('depot_responsibles').select('depot_id').eq('user_id', userId).maybeSingle(),
      supabase.rpc('get_central_reorder_alerts'),
      supabase.from('stock_requests').select('id,request_number,status,submitted_at,destination_depot_id,stock_request_lines(id,part_id,quantity,fulfilled_quantity,approved_at,parts(internal_code,description))').order('request_number', { ascending: true }).limit(100),
      supabase.from('inventory_operations').select('id,operation_number,kind,status,part_id,source_depot_id,destination_depot_id,request_line_id,quantity,created_by,administrator_approved_at,responsible_approved_at,created_at').eq('status','pending_approval').order('created_at').limit(100),
      supabase.from('purchase_replenishment_needs').select('id,part_id,request_line_id,quantity,status,parts(internal_code,description)').eq('status','open').gt('quantity',0).order('created_at').limit(100),
    ])
    if (partError || unitsError || countsError || requestsError || operationsError || needsError) setError('No se pudo cargar el inventario.')
    else {
      setParts((partRows ?? []) as unknown as Part[])
      setRequests((requestRows ?? []) as unknown as RequestSummary[])
      setAssignedDepotId(assignment?.depot_id ?? null)
      setOperations((operationRows ?? []) as InventoryOperation[])
      setPurchaseNeeds((needRows ?? []) as unknown as PurchaseNeed[])
      setUnits((units ?? []) as Unit[])
      const central = depots.find((depot) => depot.kind === 'central')
      setReorderAlerts((isAdmin || (isResponsible && central?.id === assignment?.depot_id)) ? (alertRows ?? []) as typeof reorderAlerts : [])
      const countMap: Record<string, Record<string, number>> = {}
      for (const entry of counts ?? []) {
        countMap[entry.part_id] ??= {}; countMap[entry.part_id][entry.depot_id] = Number(entry.quantity)
      }
      setUnitCounts(countMap)
    }
    setLoading(false)
  }, [userId, isAdmin, isResponsible, depots])
  useEffect(() => { void load() }, [load])

  const filteredParts = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return parts.filter((part) => !needle || [part.manufacturer_code, part.internal_code, part.description, part.brand, part.model].some((value) => value.toLocaleLowerCase().includes(needle)))
  }, [parts, query])

  async function readFile(file?: File) {
    setImportMessage(''); setImportRows([])
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.xlsx')) { setImportMessage('Selecciona un archivo .xlsx.'); return }
    try { setImportRows(checkRows(parseRows((await readSheet(file)) as unknown[][]), parts)) }
    catch (cause) { setImportMessage(cause instanceof Error ? cause.message : 'No se pudo leer el archivo.') }
  }
  function editImportRow(index: number, key: keyof Omit<ImportRow, 'rowNumber' | 'errors'>, value: string) {
    setImportRows((rows) => checkRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row), parts))
  }
  async function importData() {
    if (!supabase || !importDepot || importRows.length === 0 || importRows.some((row) => row.errors.length)) return
    setBusy(true); setImportMessage('')
    const rows = importRows.map(({ rowNumber: _rowNumber, errors: _errors, barcode_value: _barcode, ...row }) => ({ ...row, provider_cuit: row.provider_cuit.replace(/\D/g, ''), reference_cost: Number(row.reference_cost.replace(',', '.')) }))
    const { data, error: importError } = await supabase.rpc('import_inventory_rows', { p_depot_id: importDepot, p_rows: rows })
    if (importError) setImportMessage('No se completó la importación. Revisa códigos duplicados y datos del catálogo.')
    else { setImportMessage(`Importación completada: ${data?.imported_units ?? rows.length} unidades.`); setImportRows([]); await load() }
    setBusy(false)
  }
  async function submitRequest(event: FormEvent) {
    event.preventDefault(); setImportMessage('')
    if (!supabase || !requestPart || !requestDepot || !Number.isSafeInteger(requestQuantity) || requestQuantity < 1) return
    setBusy(true)
    const { error: requestError } = await supabase.rpc('submit_stock_request', { p_part_id: requestPart, p_quantity: requestQuantity, p_destination_depot_id: requestDepot })
    setImportMessage(requestError ? 'No se pudo registrar la solicitud.' : 'Solicitud registrada en la cola FIFO.')
    if (!requestError) { setRequestQuantity(1); await load() }
    setBusy(false)
  }

  async function adminApproveRequest(lineId: string) {
    if (!supabase) return
    setBusy(true); setActionMessage('')
    const { data, error: actionError } = await supabase.rpc('approve_stock_request_line', { p_request_line_id: lineId })
    setActionMessage(actionError ? actionError.message : `Solicitud aprobada. Reservadas: ${data?.reserved_central_units ?? 0}; compra estimada: ${data?.purchase_need ?? 0}.`)
    if (!actionError) await load()
    setBusy(false)
  }
  async function recordDispatch(lineId: string, quantity: number) {
    if (!supabase) return
    setBusy(true); setActionMessage('')
    const { error: actionError } = await supabase.rpc('record_request_dispatch', { p_request_line_id: lineId, p_quantity: quantity })
    setActionMessage(actionError ? actionError.message : 'Envío desde el central registrado; queda pendiente de autorización administrativa.')
    if (!actionError) await load()
    setBusy(false)
  }
  async function requestTransfer(lineId: string, sourceDepotId: string, quantity: number) {
    if (!supabase) return
    setBusy(true); setActionMessage('')
    const { error: actionError } = await supabase.rpc('create_request_transfer', { p_request_line_id: lineId, p_source_depot_id: sourceDepotId, p_quantity: quantity })
    setActionMessage(actionError ? actionError.message : 'Transferencia solicitada; requiere aprobación del depósito de origen y un administrador.')
    if (!actionError) await load()
    setBusy(false)
  }
  async function recordStockExtraction(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !extractionPart || !Number.isSafeInteger(extractionQuantity) || extractionQuantity < 1) return
    setBusy(true); setActionMessage('')
    const { error: actionError } = await supabase.rpc('record_stock_extraction', { p_part_id: extractionPart, p_quantity: extractionQuantity, p_notes: null })
    setActionMessage(actionError ? actionError.message : 'Extracción registrada; el consumo se contabiliza cuando la autoriza un administrador.')
    if (!actionError) { setExtractionQuantity(1); await load() }
    setBusy(false)
  }
  async function approveOperation(operationId: string, accept: boolean, asAdmin: boolean) {
    if (!supabase) return
    setBusy(true); setActionMessage('')
    const { error: actionError } = await supabase.rpc(asAdmin ? 'admin_approve_inventory_operation' : 'responsible_approve_inventory_operation', asAdmin ? { p_operation_id: operationId, p_accept: accept } : { p_operation_id: operationId, p_accept: accept })
    setActionMessage(actionError ? actionError.message : accept ? 'Aprobación registrada.' : 'Operación rechazada.')
    if (!actionError) await load()
    setBusy(false)
  }
  return <section aria-labelledby="inventory-heading">
    <div className="section-heading"><div><p className="eyebrow">Existencias y pedidos internos</p><h2 id="inventory-heading">Inventario y solicitudes</h2></div><span className="count-pill">{parts.length} repuestos</span></div>
    <p className="muted section-copy">Cada unidad mantiene su identificador interno. Las unidades sin número de serie comparten el código de barras del repuesto.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {reorderAlerts.length > 0 && <div className="empty-state reorder-alert" role="status"><strong>Solicitar presupuestos</strong><p>El stock central queda por debajo de 3 unidades después de considerar solicitudes pendientes.</p>{reorderAlerts.map((alert) => <span key={alert.part_id}>{alert.internal_code} · {alert.description} — disponible calculado: {alert.available_after_pending}</span>)}</div>}
    <div className="management-grid inventory-tools">
      <form className="panel form-stack" onSubmit={submitRequest}>
        <div><h3>Solicitar repuesto</h3><p className="muted">Las solicitudes se atienden por orden de llegada y quedan pendientes de aprobación.</p></div>
        <label>Repuesto<select value={requestPart} onChange={(e) => setRequestPart(e.target.value)} required><option value="">Seleccionar repuesto</option>{parts.map((part) => <option key={part.id} value={part.id}>{part.internal_code} · {part.description}</option>)}</select></label>
        <label>Cantidad<input type="number" min="1" step="1" value={requestQuantity} onChange={(e) => setRequestQuantity(Number(e.target.value))} required /></label>
        <label>Depósito destino<select value={requestDepot} onChange={(e) => setRequestDepot(e.target.value)} required><option value="">Seleccionar depósito</option>{depots.map((depot) => <option key={depot.id} value={depot.id}>{depot.name}</option>)}</select></label>
        <button className="primary-button" disabled={busy || !parts.length}>Registrar solicitud</button>
      </form>
      {isAdmin && <div className="panel form-stack">
        <div><h3>Importar inventario</h3><p className="muted">Excel .xlsx; las filas inválidas pueden corregirse antes de confirmar.</p></div>
        <label>Depósito inicial<select value={importDepot} onChange={(e) => setImportDepot(e.target.value)}><option value="">Seleccionar depósito</option>{depots.map((depot) => <option key={depot.id} value={depot.id}>{depot.name}</option>)}</select></label>
        <label>Archivo Excel<input type="file" accept=".xlsx" onChange={(e) => void readFile(e.target.files?.[0])} /></label>
        {importRows.length > 0 && <><p className="muted">{importRows.filter((row) => !row.errors.length).length} de {importRows.length} filas válidas</p><div className="table-scroll import-table"><table><thead><tr><th>Fila / código proveedor</th><th>Descripción</th><th>Serial</th><th>Código interno</th><th>Proveedor / costo</th><th>Errores</th></tr></thead><tbody>{importRows.map((row, index) => <tr key={row.rowNumber}><td><strong>Fila {row.rowNumber}</strong><input aria-label={`Código fabricante fila ${row.rowNumber}`} value={row.manufacturer_code} onChange={(e) => editImportRow(index, 'manufacturer_code', e.target.value)} /></td><td><input aria-label={`Descripción fila ${row.rowNumber}`} value={row.description} onChange={(e) => editImportRow(index, 'description', e.target.value)} /><input aria-label={`Categoría fila ${row.rowNumber}`} value={row.category} onChange={(e) => editImportRow(index, 'category', e.target.value)} placeholder="Categoría" /><input aria-label={`Marca fila ${row.rowNumber}`} value={row.brand} onChange={(e) => editImportRow(index, 'brand', e.target.value)} placeholder="Marca" /><input aria-label={`Modelo fila ${row.rowNumber}`} value={row.model} onChange={(e) => editImportRow(index, 'model', e.target.value)} placeholder="Modelo" /></td><td><input aria-label={`Número de serie fila ${row.rowNumber}`} value={row.serial_number} onChange={(e) => editImportRow(index, 'serial_number', e.target.value)} /><input aria-label={`Código de barras fila ${row.rowNumber}`} value={row.barcode_value} onChange={(e) => editImportRow(index, 'barcode_value', e.target.value)} placeholder="Debe quedar vacío" /></td><td><input aria-label={`Código interno fila ${row.rowNumber}`} value={row.internal_code} onChange={(e) => editImportRow(index, 'internal_code', e.target.value)} /></td><td><input aria-label={`CUIT proveedor fila ${row.rowNumber}`} value={row.provider_cuit} onChange={(e) => editImportRow(index, 'provider_cuit', e.target.value)} /><input aria-label={`Nombre proveedor fila ${row.rowNumber}`} value={row.provider_name} onChange={(e) => editImportRow(index, 'provider_name', e.target.value)} /><input aria-label={`Costo fila ${row.rowNumber}`} value={row.reference_cost} onChange={(e) => editImportRow(index, 'reference_cost', e.target.value)} /></td><td>{row.errors.length ? <span className="form-error">{row.errors.join(' ')}</span> : '—'}</td></tr>)}</tbody></table></div><button className="primary-button" onClick={() => void importData()} disabled={busy || !importDepot || importRows.some((row) => row.errors.length)}>Importar filas válidas</button></>}
      </div>}
    </div>
    {importMessage && <p className="empty-state" role="status">{importMessage}</p>}
    <RequestWorkflowPanel depots={depots} requests={requests} units={units} operations={operations} isAdmin={isAdmin} isCentralResponsible={isResponsible && assignedDepotId === depots.find((depot) => depot.kind === 'central')?.id} responsibleDepotId={assignedDepotId} busy={busy} message={actionMessage} onApproveRequest={(lineId) => void adminApproveRequest(lineId)} onRecordDispatch={(lineId, quantity) => void recordDispatch(lineId, quantity)} onRequestTransfer={(lineId, sourceDepotId, quantity) => void requestTransfer(lineId, sourceDepotId, quantity)} onApproveOperation={(operationId, accept, asAdmin) => void approveOperation(operationId, accept, asAdmin)} />
    {isResponsible && <form className="panel form-stack stock-extraction-form" onSubmit={recordStockExtraction}><div><h3>Registrar consumo</h3><p className="muted">La extracción se registra desde tu depósito y requiere autorización administrativa.</p></div><label>Repuesto<select value={extractionPart} onChange={(event) => setExtractionPart(event.target.value)} required><option value="">Seleccionar repuesto</option>{parts.map((part) => <option key={part.id} value={part.id}>{part.internal_code} · {part.description}</option>)}</select></label><label>Cantidad<input type="number" min="1" step="1" value={extractionQuantity} onChange={(event) => setExtractionQuantity(Number(event.target.value))} required /></label><button className="primary-button" disabled={busy || !extractionPart}>Registrar extracción</button></form>}
    {(isAdmin || (isResponsible && assignedDepotId === depots.find((depot) => depot.kind === 'central')?.id)) && <div className="panel request-queue"><div className="section-heading"><div><h3>Necesidades de compra</h3><p className="muted">Cantidades pendientes para cubrir solicitudes y reponer el mínimo central.</p></div><span className="count-pill">{purchaseNeeds.length} abiertas</span></div>{purchaseNeeds.length === 0 ? <p className="empty-state">No hay necesidades pendientes.</p> : <div className="table-scroll"><table><thead><tr><th>Repuesto</th><th>Cantidad a comprar</th><th>Solicitud</th></tr></thead><tbody>{purchaseNeeds.map((need) => <tr key={need.id}><td>{need.parts?.internal_code} · {need.parts?.description}</td><td>{need.quantity}</td><td>{need.request_line_id}</td></tr>)}</tbody></table></div>}</div>}<div className="panel inventory-panel"><div className="section-heading"><div><h3>Existencias actuales</h3><p className="muted">Costo de referencia por unidad en pesos argentinos.</p></div><input className="inventory-search" aria-label="Buscar repuestos" placeholder="Buscar código o descripción" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
      {loading ? <p className="muted" role="status">Cargando existencias…</p> : <div className="table-scroll"><table><thead><tr><th>Repuesto</th><th>Proveedor</th>{depots.map((depot) => <th key={depot.id}>{depot.name}</th>)}<th>Costo ref.</th><th>Valor central</th></tr></thead><tbody>{filteredParts.map((part) => { const central = depots.find((depot) => depot.kind === 'central'); const centralQty = central ? unitCounts[part.id]?.[central.id] ?? 0 : 0; return <tr key={part.id}><td><strong>{part.internal_code} · {part.manufacturer_code}</strong><span className="table-subtitle">{part.description} · {part.brand} {part.model}</span><details className="unit-label-list"><summary>Códigos de barras ({units.filter((unit) => unit.part_id === part.id).length})</summary>{units.filter((unit) => unit.part_id === part.id).map((unit) => <div className="unit-barcode" key={unit.id}><span>{unit.serial_number}</span><BarcodeLabel value={unit.barcode_value} /></div>)}</details></td><td>{part.providers?.name}<span className="table-subtitle">CUIT {part.providers?.cuit}</span></td>{depots.map((depot) => <td key={depot.id}>{unitCounts[part.id]?.[depot.id] ?? 0}</td>)}<td>${Number(part.reference_cost).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td><td>${(centralQty * Number(part.reference_cost)).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr> })}</tbody></table>{filteredParts.length === 0 && <p className="empty-state">No hay repuestos para mostrar.</p>}</div>}
    </div>
  </section>
}
