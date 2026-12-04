# Integración EnLoteria API

- Configurar `ENLOTERIA_TOKEN` en Render > servicio web > Environment.
- El token se lee exclusivamente desde el backend y se envía en `Authorization: Bearer ...`.
- La vista previa consulta `GET https://enloteria.com/api/v1/events?since_time=YYYY-MM-DDT00:00:00-04:00` para recuperar los eventos de la fecha solicitada, con paginación por `next_cursor` cuando `has_more` sea true.
- Se aceptan eventos `drawing.published` y `drawing.updated`; se ignoran `drawing.deleted` en la vista previa para no convertir una retirada en un resultado válido.
- La integración no guarda resultados: el guardado sigue dependiendo de la acción explícita de confirmación/importación existente.
- Si el token no está configurado o es rechazado, el importador informa el error y continúa intentando las fuentes web de respaldo.
- No incluir el token en el frontend, repositorio, capturas ni logs.

La respuesta de la API debe verificarse en Render con el token real. La compilación no fue ejecutada en este entorno porque el ZIP no incluye `node_modules`.


## Verificación de Docker / Playwright

- El `Dockerfile` instala Playwright 1.56.1 y Chromium durante la construcción de la imagen.
- El bundle del backend mantiene `playwright` como módulo externo para que Node lo cargue desde `node_modules` en tiempo de ejecución; no se deben empaquetar los binarios de Chromium dentro de `dist`.
- La construcción de Docker comprueba que el paquete Playwright puede importarse y muestra la ruta del ejecutable Chromium.
- Si Render sigue mostrando que Playwright no está disponible, confirmar que el servicio está usando `runtime: docker`, `dockerfilePath: ./Dockerfile` y que se realizó un despliegue nuevo con borrado de caché.
- El extractor HTML genérico sigue siendo una aproximación: una fuente puede responder correctamente y aun así requerir un adaptador específico de su estructura para reconocer los tres premios.
