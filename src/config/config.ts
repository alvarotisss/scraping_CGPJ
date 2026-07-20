import path from "path";
import dotenv from "dotenv";

dotenv.config();

function getBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value.trim() === "") {
    return defaultValue;
  }

  return ["true", "1", "yes", "si", "sí"].includes(value.trim().toLowerCase());
}

function getNumber(value: string | undefined, defaultValue: number): number {
  if (value === undefined || value === null || value.trim() === "") {
    return defaultValue;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : defaultValue;
}

export const CONFIG = {
  headless: getBoolean(process.env.HEADLESS, false),

  useEdge: getBoolean(process.env.USE_EDGE, true),

  edgePath: process.env.EDGE_PATH || "",

  outputRoot: path.resolve(process.env.OUTPUT_ROOT || "./output"),

  logFile: process.env.LOG_FILE || "cgpj_scraper.log",

  actionTimeoutMs: getNumber(process.env.ACTION_TIMEOUT_MS, 60000),

  downloadTimeoutMs: getNumber(process.env.DOWNLOAD_TIMEOUT_MS, 120000),

  userFilterTimeoutMs: getNumber(process.env.USER_FILTER_TIMEOUT_MS, 0),

  cgpjUrl:
    process.env.CGPJ_URL ||
    "https://www.poderjudicial.es/search/indexAN.jsp",

  cgpjDownloadDir: path.resolve(
    process.env.CGPJ_DOWNLOAD_DIR || "./output/documentos"
  ),

  cgpjExcelFile: process.env.CGPJ_EXCEL_FILE || "sentencias_cgpj.xlsx",

  cgpjResultsPerPage: getNumber(process.env.CGPJ_RESULTS_PER_PAGE, 50),

  cgpjMaxPages: getNumber(process.env.CGPJ_MAX_PAGES, 0),

  cgpjMaxResults: getNumber(process.env.CGPJ_MAX_RESULTS, 0),

  cgpjDownloadDocuments: getBoolean(process.env.CGPJ_DOWNLOAD_DOCUMENTS, true),

  cgpjWaitBetweenRowsMs: getNumber(process.env.CGPJ_WAIT_BETWEEN_ROWS_MS, 500),

  cgpjWaitBetweenDownloadsMs: getNumber(
    process.env.CGPJ_WAIT_BETWEEN_DOWNLOADS_MS,
    1000
  )
};

export const PATHS = {
  outputDir: CONFIG.outputRoot,
  logPath: path.join(CONFIG.outputRoot, CONFIG.logFile),
  cgpjDownloadDir: CONFIG.cgpjDownloadDir,
  cgpjExcelPath: path.join(CONFIG.outputRoot, CONFIG.cgpjExcelFile)
};