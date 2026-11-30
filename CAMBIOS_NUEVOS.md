# Cambios nuevos – Banca Victoria

## Área del vendedor
- Se conserva el diseño y los controles existentes.
- Se añade únicamente un selector horizontal de modalidades: Auto, Directo, Palé, 3 Cifras, 4 Cifras y Tripleta.
- Auto conserva la detección automática anterior. Las modalidades manuales fijan el tipo de jugada y validan la cantidad de cifras antes de agregarla.
- Los tipos internos se corresponden con los ya existentes: `directo`, `pale`, `terna`, `cuatrena` y `tripleta`.

## Resultados para administrador/supervisor
- Se agregaron las seis URLs proporcionadas a la lista de fuentes consultadas.
- Playwright/Chromium se instala en la imagen Docker para poder leer páginas con contenido JavaScript.
- La consulta sigue siendo de solo lectura; los resultados se muestran en la vista previa y la importación requiere confirmación.
- La confianza del resultado obtenido mediante Playwright se mantiene en `medium`; no se etiqueta como alta únicamente por haber usado un navegador.
- Se dejó de reemplazar la fecha detectada por la fecha solicitada, para no etiquetar automáticamente resultados antiguos con otra fecha.

## Nota de validación
La extracción de resultados de cada web debe probarse con sorteos reales y revisar visualmente la vista previa antes de importar. Las páginas pueden cambiar su estructura o publicar modalidades distintas.
