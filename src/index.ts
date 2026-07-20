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

  try {
    await scraper.init();
    await scraper.run();

    logger.info("Proceso finalizado correctamente.");
  } catch (error) {
    logger.error(getErrorMessage(error));
    process.exitCode = 1;
  } finally {
    await scraper.close();
  }
}

main();