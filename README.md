# GMNOA — gestión de repuestos

Aplicación web para administrar repuestos, existencias y operaciones de los seis depósitos de la empresa.

## Requisitos

- Node.js 24.15 o superior
- npm 12.2.3 o superior
- Docker Desktop para ejecutar Supabase localmente

## Desarrollo local

```sh
npm install
npm run dev
```

## Verificación local

```sh
npm run lint
npm run test:run
npm run build
```

### Verificación de la base de datos

La verificación SQL usa Supabase local y Docker; no apunta a un proyecto remoto. Con Docker Desktop iniciado y Supabase CLI instalado, ejecutar desde la raíz:

```sh
npm run db:start
npm run db:reset
npm run db:test
```

`db:reset` reconstruye la base **local** desde cero y aplica las migraciones versionadas; cualquier dato que hubiera en esa base local se elimina. `db:test` ejecuta las pruebas pgTAP de `supabase/tests/`. No usar `db:reset` contra desarrollo compartido, prueba ni producción. Revisar el destino mostrado por la CLI antes de ejecutar comandos dirigidos a una base remota.

### Integración continua en GitHub

El workflow `.github/workflows/ci.yml` se ejecuta en cada pull request y en cada push a `main`. Comprueba lint, pruebas de interfaz y compilación, y en un trabajo separado inicia Supabase local, reconstruye la base aplicando todas las migraciones y ejecuta las pruebas pgTAP. No usa secretos ni se conecta a proyectos Supabase remotos.

## Ambientes y secretos

Copiar `.env.example` a `.env.development.local` y completar `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`. Las variables `VITE_*` forman parte del código del navegador y solo pueden contener valores públicos. **Nunca** colocar una clave `service_role` o `secret` en el frontend.

Desarrollo, prueba y producción deben usar proyectos Supabase separados y credenciales propias. En Netlify, definir variables de prueba y producción en sus contextos protegidos; no reutilizar datos ni credenciales de producción en desarrollo o prueba.

## Supabase local y migraciones

La configuración local está en `supabase/config.toml`. Las migraciones versionadas se guardan en `supabase/migrations/`; probarlas primero en desarrollo, luego en prueba y finalmente en producción.

La migración de identidad crea los roles `admin`, `stock_responsible` y `requester`, seis depósitos de referencia, perfiles, asignaciones únicas de responsables, políticas RLS y auditoría de cambios de roles y asignaciones. Los nombres secundarios son etiquetas iniciales genéricas.

### Primer administrador

No se crea un administrador automáticamente. Un responsable del proyecto debe crear la primera cuenta desde Supabase Auth y ejecutar `supabase/scripts/bootstrap-first-admin.sql` desde el SQL Editor, reemplazando el correo de ejemplo. Esta operación es solo para el primer administrador. Las demás cuentas se crearán desde la aplicación.

Los administradores crean cuentas con una contraseña inicial; el administrador confirma la cuenta al crearla. En el primer ingreso, la persona debe establecer una contraseña distinta. La contraseña inicial solo se envía a la Edge Function por HTTPS, no se devuelve ni se registra en auditoría.

## Edge Functions

`manage-users` administra altas, roles y desactivaciones. `change-initial-password` verifica la contraseña inicial y completa el cambio obligatorio. Ambas funciones requieren un JWT autenticado; las acciones administrativas comprueban el rol `admin` y usan la clave secreta únicamente en el servidor.

## Despliegue

Netlify ejecuta `npm run build`, publica `dist` y aplica la regla SPA de `netlify.toml`. `.node-version` fija Node.js y `netlify.toml` fija npm para que la compilación use las versiones declaradas por el proyecto.

### Configuración de Netlify y ambientes

1. Conectar en Netlify el repositorio de GitHub, usar la raíz como directorio base y establecer `main` como rama de producción. Habilitar Deploy Previews para pull requests y branch deploys para ramas de prueba.
2. En la configuración de variables de entorno de Netlify, definir `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con alcance de compilación. Configurar valores distintos para los contextos `Production`, `Deploy Previews` y la rama de pruebas. Cada contexto debe apuntar a su proyecto Supabase separado.
3. Configurar en Supabase Auth la URL del sitio de producción y las URL de retorno permitidas para producción y previews. No habilitar previews contra el proyecto de producción.
4. No guardar valores de ambiente en `netlify.toml` ni en Git. La clave publishable se incluye en el frontend y no debe permitir privilegios por sí sola; nunca configurar claves `service_role` o `secret` como variables `VITE_*`.
5. Probar primero el preview con el proyecto Supabase de prueba. La publicación de producción ocurre al integrar cambios en `main`.

Las variables de Netlify se insertan durante la compilación. Al cambiarlas hay que generar un nuevo deploy. Los contextos de producción, deploy preview y branch deploy permiten asignar valores diferentes; las variables deben guardarse en la configuración de Netlify y no en el repositorio. [Documentación de contextos de deploy](https://docs.netlify.com/deploy/deploy-overview/), [variables por contexto](https://docs.netlify.com/build/environment-variables/overview/) y [versionado de dependencias](https://docs.netlify.com/build/configure-builds/manage-dependencies/).

## Inventario inicial y solicitudes

La migración `20261124000200_inventory_and_requests.sql` agrega proveedores (CUIT), catálogo, historial de costo por unidad, unidades físicas, solicitudes FIFO, operaciones de stock, necesidades de reposición y auditoría, con RLS habilitado y sin permisos directos de escritura desde el cliente.

La importación inicial es solo para administradores. El archivo debe ser `.xlsx` y contener exactamente estos encabezados:

1. Código de parte del fabricante
2. Descripción
3. Número de serie
4. Categoría
5. Código de barras del número de serie (vacío; lo genera GMNOA)
6. Código interno
7. CUIT del proveedor
8. Nombre del proveedor
9. Marca
10. Modelo
11. Costo de referencia por unidad en ARS

Se muestra una vista previa editable y se validan CUIT, costo, códigos únicos, asociación única con proveedor y códigos de barras vacíos. Cada serie obtiene un identificador interno y un código Code 128 generado por el servidor; las unidades "sin número de serie" comparten el código de barras del repuesto. Conviene guardar códigos y números de serie como texto en Excel para preservar ceros iniciales.

La pantalla permite registrar solicitudes enteras, muestra una cola ordenada por llegada e informa al responsable del depósito central cuando la existencia calculada después de solicitudes pendientes es menor a tres. El historial de costo conserva cada costo inicial importado y cada cambio posterior de la lista.

Los tests del módulo están en `src/features/inventory/InventoryPage.test.tsx` y `supabase/tests/inventory_requests_test.sql`.
### Aprobaciones y disponibilidad

La migración `20261124000300_request_approvals_and_transfers.sql` implementa estos pasos:

- La aprobación administrativa de una solicitud sigue FIFO por repuesto y reserva primero las unidades centrales disponibles.
- El responsable central registra la transferencia de esas unidades al depósito solicitado; un administrador la autoriza. El consumo es una extracción posterior registrada por el responsable del depósito y contabilizada al aprobarla un administrador.
- Para faltantes, el responsable central propone una transferencia desde un depósito secundario. El responsable de origen acepta o rechaza la extracción y un administrador autoriza la transferencia. La unidad llega al central y queda reservada para la solicitud antes de su extracción.
- La necesidad de compra se crea al aprobar la solicitud con el faltante más la reposición necesaria para terminar con tres unidades centrales. Cada transferencia confirmada reduce esa necesidad; un rechazo la restaura.
- Las alertas de presupuestos consideran solicitudes pendientes y reservas existentes.

#### Criterios de aceptación de esta entrega

1. Un administrador puede aprobar solo la solicitud pendiente más antigua del repuesto y las unidades centrales quedan reservadas sin ser consumidas.
2. El responsable central puede registrar extracción únicamente hasta el total reservado para la solicitud; el consumo sucede tras la autorización administrativa.
3. Una transferencia desde un secundario no mueve existencias hasta que la aprueban su responsable y un administrador; un envío desde el central lo registra su responsable y requiere autorización administrativa.
4. Los faltantes generan una necesidad de compra que se ajusta al reservar o rechazar una transferencia, y mantiene el mínimo de tres en el central después de cubrir la solicitud.
5. Los usuarios solo ven acciones que corresponden a sus roles y depósito; las operaciones se escriben mediante funciones SQL con validaciones.
6. Todas las tablas nuevas están protegidas por RLS y el cliente no tiene permisos de escritura directa.

Las pruebas están en `src/features/inventory/InventoryPage.test.tsx`, `src/features/inventory/RequestWorkflowPanel.test.tsx`, `supabase/tests/inventory_requests_test.sql` y `supabase/tests/request_approvals_test.sql`.

## Compras a proveedores y pagos

La migración `20261124000400_supplier_purchasing.sql` agrega solicitudes y respuestas de presupuestos, pedidos con varias líneas de un solo proveedor, aprobación administrativa, recepciones parciales, existencias serializadas en el depósito central, cuentas por pagar informativas por recepción y pagos parciales mediante cheque, transferencia, tarjeta de crédito o efectivo. Cada respuesta registra proveedor, fecha, costo unitario y referencia u observación; actualiza la lista principal y el historial de costos.

### Criterios de aceptación

1. El responsable central registra solicitud de presupuesto desde una alerta y guarda la respuesta; costo e historial quedan actualizados.
2. El responsable prepara pedidos con varias líneas de un proveedor y un administrador los aprueba.
3. Las recepciones parciales no superan la cantidad pendiente; cada unidad entra al central con identificador y código de barras generados y crea una cuenta por pagar por la entrega. Las unidades recibidas se reservan FIFO para solicitudes aprobadas que esperaban compra y reducen las necesidades abiertas.
4. La cuenta admite pagos parciales sin superar el saldo y registra medio de pago y referencia opcional.
5. Todas las tablas nuevas tienen RLS, sin escritura directa desde el cliente; los cambios usan RPCs validadas y registran auditoría.
6. Solo el responsable central registra presupuestos, pedidos, recepciones y pagos; un administrador aprueba los pedidos.
7. La pantalla se adapta a PC y celular y muestra importes en ARS.

Las pruebas están en `src/features/purchasing/PurchasingPage.test.tsx` y `supabase/tests/supplier_purchasing_test.sql`.


## Informes y auditoría

La migración `20261124000500_reports_and_audit.sql` agrega funciones seguras para consultar consumo por extracción aprobada, valoración actual por depósito y unifica la auditoría de identidad y los eventos operativos. El consumo usa el último costo histórico vigente al aprobar cada extracción; la valoración multiplica las unidades actuales por el costo de referencia actual. Los importes se expresan en ARS y las fechas se interpretan en GMT-3.

### Criterios de aceptación

1. El informe de consumo permite filtrar fechas y depósito e incluye solo extracciones aprobadas, con cantidades, costo unitario promedio ponderado e importe total.
2. La valoración informa unidades y valor actual por repuesto y depósito usando el costo de referencia vigente.
3. Un responsable puede consultar solamente el depósito que tiene asignado; un administrador puede consultar todos.
4. El panel de auditoría reúne eventos de identidad, inventario, compras, recepciones y pagos, permite paginar el historial y solo los administradores pueden consultarlo.
5. El servidor valida rangos de fechas, rol y depósito; las funciones usan una ruta de búsqueda vacía y no requieren claves secretas en el navegador.
6. La interfaz muestra totales en ARS y timestamps de auditoría en GMT-3, y se adapta a PC y celular.

Las pruebas de interfaz están en `src/features/reports/ReportsPage.test.tsx`; las comprobaciones de permisos SQL, en `supabase/tests/reports_audit_test.sql`.


## Retención y archivo histórico

La migración `20261124000600_retention_archive.sql` crea un archivo JSON consultable en PostgreSQL, particionado por año según la fecha original del registro. Supabase Cron ejecuta diariamente el archivado por lotes a las 03:00 de Argentina. Se archivan auditorías, costos reemplazados, solicitudes cerradas, movimientos terminales, pedidos recibidos o rechazados y pagados, cotizaciones cerradas y unidades ya consumidas, siempre que todos los registros dependientes hayan superado cinco años.

Los pedidos, solicitudes y cuentas por pagar que sigan abiertos permanecen en las tablas operativas sin importar su antigüedad. La vista de archivo está disponible para administradores, admite filtros por fechas, tipo y texto, y pagina los resultados. Los reportes de consumo combinan el historial de costos activo y archivado para conservar la valoración histórica.

### Criterios de aceptación

1. El proceso diario archiva lotes de datos con más de cinco años sin mover solicitudes, pedidos ni cuentas pendientes.
2. Una operación se archiva con sus filas dependientes y payload íntegro; se conserva la fecha original, la fecha de archivo, el origen y su identificador.
3. Los archivos quedan particionados por año y consultables desde la aplicación por tipo, período, texto e identificador.
4. Solo administradores consultan el payload histórico; el navegador no obtiene acceso directo a la tabla privada ni puede ejecutar el job.
5. La consulta histórica de consumo puede recuperar costos unitarios desde el archivo; la valoración actual sigue usando el costo vigente del catálogo.
6. El cron y las funciones validan tamaño de lote, rango, filtro y paginación; todo acceso usa funciones con ruta de búsqueda vacía.

Las pruebas de interfaz están en `src/features/archive/ArchivePage.test.tsx`; las pruebas SQL de particiones, ejecución y permisos, en `supabase/tests/retention_archive_test.sql`.
