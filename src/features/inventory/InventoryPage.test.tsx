import { describe, expect, it } from 'vitest'
import { checkRows, parseRows } from './InventoryPage'

const valid = {
  manufacturer_code: 'M-100', description: 'Filtro hidráulico', serial_number: 'SN-1', category: 'Filtros',
  barcode_value: '', internal_code: 'INT-100', provider_cuit: '20123456789', provider_name: 'Proveedor SA',
  brand: 'Marca', model: 'Modelo', reference_cost: '12500.50', rowNumber: 2, errors: [],
}

describe('inventory Excel import validation', () => {
  it('requires the agreed columns and treats an empty serial as no factory serial', () => {
    const rows = parseRows([[
      'Código de parte del fabricante', 'Descripción', 'Número de serie', 'Categoría', 'Código de barras del número de serie',
      'Código interno', 'CUIT del proveedor', 'Nombre del proveedor', 'Marca', 'Modelo', 'Costo de referencia',
    ], ['M-100', 'Filtro hidráulico', '', 'Filtros', '', 'INT-100', '20-12345678-9', 'Proveedor SA', 'Marca', 'Modelo', 12500.5]])
    expect(rows[0].serial_number).toBe('sin número de serie')
    expect(rows[0].errors).toEqual([])
  })

  it('flags a provided barcode because the app generates it', () => {
    expect(checkRows([{ ...valid, barcode_value: '123' }])[0].errors).toContain('Deja vacío el código de barras; lo genera la aplicación.')
  })

  it('allows the same internal code for rows of the same part and rejects it across parts', () => {
    const samePart = checkRows([{ ...valid }, { ...valid, serial_number: 'SN-2', rowNumber: 3 }])
    expect(samePart.every((row) => row.errors.length === 0)).toBe(true)
    const duplicate = checkRows([{ ...valid }, { ...valid, manufacturer_code: 'M-200', rowNumber: 3 }])
    expect(duplicate[1].errors).toContain('El código interno está repetido para otro repuesto.')
  })
})
