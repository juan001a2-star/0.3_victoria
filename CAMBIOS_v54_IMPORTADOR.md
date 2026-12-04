# Banca Victoria v54 — correcciones del importador de resultados

Esta versión parte del ZIP v53 recibido y limita los cambios al despliegue del scraper, su ejecución con Playwright y la fecha local usada por la pantalla de sorteos.

## Cambios

1. El bundle del backend deja `playwright` como dependencia externa (`--external:playwright`). Así Node la carga desde `node_modules` en el servidor y esbuild no intenta incluir Chromium dentro del bundle.
2. Docker instala Playwright 1.56.1 y Chromium, y ahora comprueba durante la construcción que Playwright se puede importar y muestra la ruta del ejecutable Chromium.
3. La ejecución de Chromium usa opciones adecuadas para contenedores Linux (`--no-sandbox` y `--disable-dev-shm-usage`).
4. La navegación automatizada usa `domcontentloaded` en lugar de `networkidle`, que puede quedarse esperando indefinidamente en páginas con analítica o conexiones persistentes.
5. Los errores distinguen entre paquete Playwright ausente y Chromium que no puede arrancar.
6. La fecha por defecto de la pantalla y del backend se calcula en la zona `America/Cayenne`, evitando el desfase entre UTC y la fecha local.
7. La fecha de los eventos EnLoteria se normaliza a `YYYY-MM-DD` antes de compararla con la fecha solicitada.

## Importante: límites que siguen requiriendo validación

- La compilación de Docker verifica la disponibilidad de Playwright/Chromium, pero no verifica que cada sitio externo entregue resultados.
- `loteriasdominicanas.com` puede seguir rechazando solicitudes con HTTP 403. Playwright no garantiza saltarse las protecciones del sitio.
- El extractor de páginas web sigue siendo genérico. Cada fuente puede necesitar un adaptador específico para leer con precisión sus tres premios y la fecha del sorteo.
- La integración EnLoteria necesita un `ENLOTERIA_TOKEN` válido configurado como variable secreta en Render. No incluir el token en el repositorio.
- No se importan resultados automáticamente: el administrador/supervisor debe revisar y confirmar los números en la vista previa.

## Despliegue

1. Subir el contenido de este ZIP al repositorio GitHub de Victoria, conservando la carpeta `app` como raíz del proyecto si así está configurado el repositorio.
2. Confirmar que Render usa Docker y el `Dockerfile` de este proyecto.
3. Hacer un despliegue nuevo con borrado de caché para reconstruir la imagen y descargar Chromium.
4. Revisar los logs de construcción: debe aparecer `Playwright listo:` seguido de la ruta de Chromium.
5. Probar Importar resultados con una fecha concreta y revisar el detalle de errores por fuente.
6. Configurar `ENLOTERIA_TOKEN` en Render > Environment, si se dispone de un token válido.
