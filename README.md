# Scraping Sentencias CGPJ

## Resumen

Este proyecto automatiza la búsqueda y descarga de sentencias judiciales desde el buscador del CGPJ:

https://www.poderjudicial.es/search/indexAN.jsp

El scraper realiza el siguiente proceso:

1. Abre la plataforma del CGPJ.
2. Cierra el aviso legal si aparece.
3. Rellena el campo de texto libre.
4. Selecciona jurisdicción.
5. Selecciona tipo de resolución.
6. Selecciona tipo de órgano.
7. Configura 50 resultados por página.
8. Ejecuta la búsqueda.
9. Recorre los resultados.
10. Extrae metadatos de cada sentencia.
11. Descarga el PDF de cada sentencia.
12. Guarda los documentos en la carpeta configurada.
13. Genera un Excel de control.
14. Genera un log de ejecución.

## Instalación

```bash
npm install
npm run typecheck
npm run start
``