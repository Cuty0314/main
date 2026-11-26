import { useState } from 'react'

type Depot = { id: string; name: string; code: string; kind: 'central' | 'secondary' }
type RequestLine = { id: string; quantity: number; fulfilled_quantity: number; approved_at: string | null; parts: { internal_code: string; description: string } | null }
type StockRequest = { id: string; request_number: number; status: string; submitted_at: string; destination_depot_id: string; stock_request_lines: RequestLine[] }
type Unit = { id: string; depot_id: string; reserved_for_request_line: string | null; reserved_for_operation: string | null }
type InventoryOperation = { id: string; operation_number: number; kind: string; status: string; source_depot_id: string | null; destination_depot_id: string | null; request_line_id: string | null; quantity: number; administrator_approved_at: string | null; responsible_approved_at: string | null }

type Props = {
  depots: Depot[]
  requests: StockRequest[]
  units: Unit[]
  operations: InventoryOperation[]
  isAdmin: boolean
  isCentralResponsible: boolean
  responsibleDepotId: string | null
  busy: boolean
  message: string
  onApproveRequest: (lineId: string) => void
  onRecordDispatch: (lineId: string, quantity: number) => void
  onRequestTransfer: (lineId: string, depotId: string, quantity: number) => void
  onApproveOperation: (operationId: string, accept: boolean, asAdmin: boolean) => void
}

export function RequestWorkflowPanel({ depots, requests, units, operations, isAdmin, isCentralResponsible, responsibleDepotId, busy, message, onApproveRequest, onRecordDispatch, onRequestTransfer, onApproveOperation }: Props) {
  const [sources, setSources] = useState<Record<string, string>>({})
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const centralDepotId = depots.find((depot) => depot.kind === 'central')?.id

  return <>
    <div className="panel request-queue">
      <div className="section-heading"><div><h3>Solicitudes FIFO</h3><p className="muted">Al aprobar se reservan unidades centrales; el central envía las disponibles y los faltantes pueden solicitarse a un secundario.</p></div></div>
      {message && <p className="empty-state" role="status">{message}</p>}
      {requests.length === 0 ? <p className="empty-state">No hay solicitudes registradas.</p> : <div className="table-scroll"><table><thead><tr><th>Número</th><th>Depósito</th><th>Repuesto</th><th>Atendido / pedido</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{requests.map((request) => request.stock_request_lines.map((line) => {
        const reserved = units.filter((unit) => unit.reserved_for_request_line === line.id && unit.depot_id === centralDepotId && unit.reserved_for_operation === null).length
        const pendingTransfer = operations.filter((operation) => operation.request_line_id === line.id && operation.kind === 'transfer').reduce((sum, operation) => sum + operation.quantity, 0)
        const remaining = Math.max(0, line.quantity - line.fulfilled_quantity - reserved - pendingTransfer)
        const state = request.status === 'fulfilled' ? 'Atendida' : line.approved_at ? `Aprobada · ${reserved} reservadas` : request.status === 'partially_fulfilled' ? 'Parcial' : 'Pendiente de aprobación'
        return <tr key={line.id}>
          <td>{request.request_number}<span className="table-subtitle">{new Date(request.submitted_at).toLocaleString('es-AR')}</span></td>
          <td>{depots.find((depot) => depot.id === request.destination_depot_id)?.name}</td>
          <td>{line.parts?.internal_code} · {line.parts?.description}</td><td>{line.fulfilled_quantity} / {line.quantity}</td><td>{state}</td>
          <td className="request-actions">
            {isAdmin && !line.approved_at && request.status !== 'fulfilled' && <button className="text-button" disabled={busy} onClick={() => onApproveRequest(line.id)}>Aprobar y reservar</button>}
            {isCentralResponsible && line.approved_at && reserved > 0 && <button className="text-button" disabled={busy} onClick={() => onRecordDispatch(line.id, reserved)}>Preparar envío ({reserved})</button>}
            {isCentralResponsible && line.approved_at && remaining > 0 && <div className="transfer-request-controls"><select aria-label={`Depósito de origen para solicitud ${request.request_number}`} value={sources[line.id] ?? ''} onChange={(event) => setSources((value) => ({ ...value, [line.id]: event.target.value }))}><option value="">Origen secundario</option>{depots.filter((depot) => depot.kind === 'secondary').map((depot) => <option key={depot.id} value={depot.id}>{depot.name}</option>)}</select><input aria-label={`Cantidad a transferir para solicitud ${request.request_number}`} type="number" min="1" max={remaining} value={quantities[line.id] ?? remaining} onChange={(event) => setQuantities((value) => ({ ...value, [line.id]: Number(event.target.value) }))} /><button className="text-button" disabled={busy || !sources[line.id]} onClick={() => onRequestTransfer(line.id, sources[line.id], quantities[line.id] ?? remaining)}>Pedir transferencia</button></div>}
          </td>
        </tr>
      }))}</tbody></table></div>}
    </div>
    <div className="panel request-queue"><div className="section-heading"><div><h3>Aprobaciones de movimientos</h3><p className="muted">La transferencia requiere aprobación del responsable de origen y un administrador.</p></div><span className="count-pill">{operations.length} pendientes</span></div>
      {operations.length === 0 ? <p className="empty-state">No hay operaciones pendientes visibles.</p> : <div className="table-scroll"><table><thead><tr><th>Operación</th><th>Origen</th><th>Destino</th><th>Cantidad</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{operations.map((operation) => <tr key={operation.id}><td>#{operation.operation_number} · {operation.kind === 'transfer' ? 'Transferencia' : 'Extracción'}</td><td>{depots.find((depot) => depot.id === operation.source_depot_id)?.name ?? '—'}</td><td>{depots.find((depot) => depot.id === operation.destination_depot_id)?.name ?? '—'}</td><td>{operation.quantity}</td><td>{operation.administrator_approved_at ? 'A la espera del responsable' : operation.responsible_approved_at ? 'A la espera del administrador' : 'Pendiente de ambas aprobaciones'}</td><td className="request-actions">{operation.kind === 'transfer' && responsibleDepotId === operation.source_depot_id && !operation.responsible_approved_at && <><button className="text-button" disabled={busy} onClick={() => onApproveOperation(operation.id, true, false)}>Aceptar salida</button><button className="text-button danger-text" disabled={busy} onClick={() => onApproveOperation(operation.id, false, false)}>Rechazar</button></>}{isAdmin && !operation.administrator_approved_at && <><button className="text-button" disabled={busy} onClick={() => onApproveOperation(operation.id, true, true)}>Autorizar</button><button className="text-button danger-text" disabled={busy} onClick={() => onApproveOperation(operation.id, false, true)}>Rechazar</button></>}</td></tr>)}</tbody></table></div>}
    </div>
  </>
}
