# Simulador de log?stica

Aplicaci?n local con una entrada por c?digo. El c?digo con importes abre la vista de Administraci?n; el c?digo sin importes abre la vista operativa de Tr?fico. Se conserva el margen porcentual y los indicadores de viabilidad en Tr?fico.

## Abrir

Con Node.js 18 o posterior instalado, ejecutar `iniciar.cmd` o `npm start`, y abrir http://127.0.0.1:8080. El servidor escucha solo en esta computadora. No se configur? publicaci?n web.

## C?digos

Al primer inicio se crea `accesos.local.json` con dos c?digos aleatorios: `administracion` permite ver importes y `trafico` los oculta. Para cambiarlos, detener el servidor, editar ese archivo y volver a iniciar. Deben ser distintos. El archivo est? excluido de Git. La sesi?n dura ocho horas y permite cerrar sesi?n desde cada vista.

La clave se valida en el servidor y los importes no se env?an a la vista de Tr?fico. Quien administra los archivos de esta computadora puede modificar la configuraci?n; este acceso no reemplaza los permisos del servicio GAS ni protege su URL externa.

## Google Apps Script

El servidor local env?a el c?lculo al despliegue existente, sigue las redirecciones y valida la respuesta JSON. El l?mite de espera es de 65 segundos. No repite autom?ticamente la misma solicitud fallida. Los mensajes distinguen problemas de red, HTTP, acceso a Google y respuestas inesperadas. No se modificaron el proyecto GAS ni la hoja.

- Hoja: https://docs.google.com/spreadsheets/d/1VqGk8du72zoB8qq7IAU2xF56jem4o_7MEG6XwDOf4Xs/edit
- Proyecto: https://script.google.com/u/0/home/projects/15VXRfjjCVe2VbZ-BPyEv4s_ShLFw51YXFyUMZYyCSwdLXka3fDLdUFfe/edit

El c?digo remoto exacto todav?a no fue recuperado. La correcci?n local mejora las solicitudes y los errores; reducir el tiempo del c?lculo dentro de GAS requiere revisar esa versi?n y sus registros.

## Mapas

Ambas vistas usan el endpoint est?ndar de OpenStreetMap, env?an la referencia de origen y comparten el respaldo CARTO si falla la carga. Si ambos proveedores est?n bloqueados, se informa el problema conservando las paradas. Abrir siempre mediante el servidor, no como archivo HTML. Mapas y c?lculos requieren Internet.

## Archivos y verificaci?n

Una ?nica direcci?n `/app` sirve la vista seg?n el c?digo; los HTML internos se conservan separados para mantener impresi?n y funciones espec?ficas. La conexi?n y los mapas se comparten en `public/shared.js`. Los originales de `C:\Simulador` permanecen intactos.

Se verificaron sintaxis, acceso, cierre de sesi?n, bloqueo de rutas directas, filtrado de importes y mensajes ante HTTP 403 y respuestas HTML con un servicio simulado. Falta validar un viaje real y la PC afectada por el bloqueo del mapa.
