import { CONFIG, PATHS } from "./config/config";
import { ensureRuntimeFolders, getErrorMessage } from "./utils/helpers";
import { logger } from "./services/logger.service";
import { CgpjScraper } from "./scrapers/cgpj.scraper";

async function main(): Promise<void> {
  ensureRuntimeFolders();

  logger.info("==================================================");
  logger.info("SCRAPER SENTENCIAS CGPJ");
  logger.info("==================================================");
  logger.info(`URL CGPJ: ${CONFIG.cgpjUrl}`);
  logger.info(`HEADLESS: ${CONFIG.headless}`);
  logger.info(`USE_EDGE: ${CONFIG.useEdge}`);
  logger.info(`EDGE_PATH: ${CONFIG.edgePath || "No definido"}`);
  logger.info(`OUTPUT_DIR: ${PATHS.outputDir}`);
  logger.info(`DOWNLOAD_DIR: ${PATHS.cgpjDownloadDir}`);
  logger.info(`EXCEL_PATH: ${PATHS.cgpjExcelPath}`);
  logger.info(`LOG_PATH: ${PATHS.logPath}`);
  logger.info(`RESULTADOS POR PÁGINA: ${CONFIG.cgpjResultsPerPage}`);
  logger.info(
    `MAX_PAGES: ${CONFIG.cgpjMaxPages === 0 ? "Todas" : CONFIG.cgpjMaxPages}`
  );
  logger.info(
    `MAX_RESULTS: ${
      CONFIG.cgpjMaxResults === 0 ? "Todos" : CONFIG.cgpjMaxResults
    }`
  );
  logger.info(`DOWNLOAD_DOCUMENTS: ${CONFIG.cgpjDownloadDocuments}`);
  logger.info("==================================================");

  const scraper = new CgpjScraper();

  setupGracefulShutdown(scraper);

  try {
    await scraper.init();
    await scraper.run();

    if (scraper.isCancelRequested()) {
      logger.warn("Proceso cancelado por el usuario de forma controlada.");
    } else {
      logger.info("Proceso finalizado correctamente.");
    }
  } catch (error) {
    if (scraper.isCancelRequested()) {
      logger.warn(`Proceso cancelado por el usuario: ${getErrorMessage(error)}`);
    } else {
      logger.error(getErrorMessage(error));
      process.exitCode = 1;
    }
  } finally {
    logger.info("Guardando filas pendientes en Excel antes de cerrar...");
    await scraper.flushPendingRows();

    logger.info("Cerrando navegador...");
    await scraper.close();

    logger.info("Cierre finalizado.");
  }
}

function setupGracefulShutdown(scraper: CgpjScraper): void {
  let alreadyRequested = false;

  const handler = (signal: NodeJS.Signals): void => {
    if (alreadyRequested) {
      logger.error(
        `Se ha recibido ${signal} por segunda vez. Forzando cierre inmediato.`
      );

      process.exit(130);
    }

    alreadyRequested = true;

    logger.warn("==================================================");
    logger.warn(`Se ha recibido ${signal}. Cancelación solicitada.`);
    logger.warn("El scraper terminará la operación actual, guardará el Excel y cerrará.");
    logger.warn("Si quieres forzar cierre inmediato, pulsa Ctrl+C otra vez.");
    logger.warn("==================================================");

    scraper.requestCancel();
  };

  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
}

main();
``