# Integración EnLoteria API

- Configurar `ENLOTERIA_TOKEN` en Render > servicio web > Environment.
- El token se lee exclusivamente desde el backend y se envía en `Authorization: Bearer ...`.
- La vista previa consulta `GET https://enloteria.com/api/v1/events?since_time=YYYY-MM-DDT00:00:00-04:00` para recuperar los eventos de la fecha solicitada, con paginación por `next_cursor` cuando `has_more` sea true.
- Se aceptan eventos `drawing.published` y `drawing.updated`; se ignoran `drawing.deleted` en la vista previa para no convertir una retirada en un resultado válido.
- La integración no guarda resultados: el guardado sigue dependiendo de la acción explícita de confirmación/importación existente.
- Si el token no está configurado o es rechazado, el importador informa el error y continúa intentando las fuentes web de respaldo.
- No incluir el token en el frontend, repositorio, capturas ni logs.

La respuesta de la API debe verificarse en Render con el token real. La compilación no fue ejecutada en este entorno porque el ZIP no incluye `node_modules`.
