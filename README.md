# Tarifador Coating: GitHub Pages + GAS

GitHub Pages sirve la interfaz de `public/`. Google Apps Script valida los codigos, administra sesiones, consulta las tarifas, calcula los costos y filtra los importes segun el permiso. La interfaz no necesita un servidor Node en produccion.

## Estado

Adaptacion preparada a partir del script completo aportado por el usuario. No se ha instalado ni desplegado en el editor GAS. `public/config.js` queda sin URL hasta completar ese paso para evitar usar por error el despliegue antiguo sin autenticacion. El flujo de Pages se ejecuta manualmente y no publica con la URL vacia.

## 1. Instalar GAS

Guardar una copia del codigo vigente del proyecto antes de reemplazarlo. En el mismo proyecto GAS, reemplazar el codigo por `gas/AccesoCoating.gs` seguido de `gas/MotorCoating.gs`, o crear esos dos archivos y quitar el codigo anterior duplicado. Debe existir una sola funcion `doPost` y una sola `doGet`. No agregar estos archivos junto a copias anteriores de las mismas funciones.

El motor conserva las reglas del script entregado: hoja de tarifas, cache de rutas de 10 minutos, restricciones de orden, peajes, ayudante y ranking. Solo se renombran las tres entradas originales para que todas las solicitudes pasen por el control de acceso.

En Configuracion del proyecto > Propiedades de la secuencia de comandos, crear `COATING_ADMIN_CODE` y `COATING_TRAFICO_CODE` con codigos distintos de al menos 12 caracteres. Se pueden conservar los codigos locales existentes. Ejecutar `configurarAccesosCoating` desde el editor. Esta funcion guarda hashes con salt y elimina las propiedades con los codigos en claro. No colocar codigos en GitHub, HTML ni parametros de URL.

Crear una version nueva del despliegue de aplicacion web, ejecutada como el propietario con acceso a las hojas y Maps. Para una interfaz publica de Pages con codigos propios, el despliegue debe admitir visitantes sin iniciar sesion en Google; los datos permanecen protegidos por la validacion de codigo/token en `doPost`. Si la cuenta Workspace lo impide, un administrador debe habilitar una modalidad compatible. Autorizar los servicios que solicite el proyecto.

Actualizar el despliegue anterior que devolvia calculos sin autenticar, o retirarlo cuando deje de usarse, para que no quede una via de acceso directo a los importes. La version local antigua deja de ser compatible con la API nueva; se conserva separada como referencia.

## 2. Conectar y comprobar

Copiar la URL de la aplicacion terminada en `/exec` a `gasUrl` en `public/config.js`. No usar la URL del editor ni `/dev`.

El cliente envia POST de tipo `text/plain` y sigue las redirecciones de ContentService, sin cookies ni preflight. Debe verificarse en el navegador real despues de desplegar GAS; si la red o los permisos bloquean la respuesta, el acceso mostrara un mensaje y no cambiara al endpoint antiguo.

Las sesiones duran hasta seis horas y pueden terminar antes si Google elimina entradas de cache. El token se guarda solo en la sesion de esa pestana. Cerrar sesion lo revoca en GAS. Cambiar codigos mediante la funcion de configuracion invalida las sesiones anteriores.

El codigo sin importes conserva margen porcentual y estados de viabilidad. GAS excluye montos, tarifas por cliente, valores monetarios del ranking y logs internos. Cambiar el HTML, abrir Administracion directamente o enviar otro rol no amplia los permisos.

## 3. Publicar Pages

En Settings > Pages seleccionar GitHub Actions. Ejecutar manualmente el flujo `Publicar interfaz Coating` despues de probar la API. Solo se publica `public/`; `gas/`, pruebas y archivos locales no forman parte del sitio.

Direccion esperada si GitHub habilita Pages para esta cuenta y repositorio: `https://consultassli.github.io/tarifador-coating/`. No considerar esa direccion activa hasta que el despliegue termine correctamente.

El repositorio es privado. Si la cuenta no tiene un plan que permita Pages en repositorios privados, se necesitara un plan compatible o cambiarlo a publico. No cambiar la visibilidad automaticamente. El sitio Pages puede ser accesible por cualquiera, mientras que los datos requieren el codigo validado en GAS.

## Verificacion

`npm test` comprueba acceso, permisos ante roles manipulados, filtrado de montos, cierre de sesion, rotacion de codigos, bloqueo de consultas simultaneas, datos invalidos y sintaxis. La comprobacion completa de Google Sheets, Maps, CORS y GitHub Pages requiere el despliegue real y un viaje de ejemplo.

No se versionan claves ni datos de pedidos. Proveedores incluidos: BAGUR, FERNANDEZ LEZCANO, MARTINEZ, SLI y RAGO LOGISTICA SRL. Las tarifas se mantienen en Google Sheets.
