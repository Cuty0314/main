# Migraciones de base de datos

Aplicar las migraciones en orden ascendente en cada ambiente. Cada cambio debe incluir restricciones, RLS, permisos y pruebas SQL pertinentes.

| Orden | Archivo | Alcance |
| --- | --- | --- |
| 1 | `20261124000100_identity_and_depots.sql` | Identidad, roles, seis depósitos, asignaciones y auditoría de acceso. |
| 2 | `20261124000200_inventory_and_requests.sql` | Proveedores, catálogo, series, importación, inventario, solicitudes, costos y auditoría operativa. |
| 3 | `20261124000300_request_approvals_and_transfers.sql` | Aprobaciones, reservas, transferencias y necesidades de compra. |
| 4 | `20261124000400_supplier_purchasing.sql` | Presupuestos, pedidos, recepciones parciales, cuentas por pagar y pagos. |
| 5 | `20261124000500_reports_and_audit.sql` | Consumo valorizado, valoración y consulta de auditoría. |
| 6 | `20261124000600_retention_archive.sql` | Archivo particionado de registros cerrados de más de cinco años y consulta administrativa. |

Para reconstruir y probar la base local, ver la sección **Verificación de la base de datos** del README raíz. Las pruebas SQL están en `supabase/tests/`; no se deben usar comandos de reinicio contra ambientes compartidos o productivos.
