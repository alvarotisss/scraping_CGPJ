import { Browser, BrowserContext, chromium, Page } from "playwright";
import { CONFIG } from "../config/config";
import { SentenciaRow } from "../models/sentencia.model";
import { getErrorMessage, nowIso, sleep } from "../utils/helpers";
import { logger } from "../services/logger.service";
import { excelService } from "../services/excel.service";
import { cgpjDownloadService } from "../services/cgpj-download.service";

export class CgpjScraper {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private totalProcessed = 0;

  async init(): Promise<void> {
    logger.info("Inicializando navegador...");

    if (CONFIG.headless) {
      throw new Error(
        "HEADLESS debe estar en false porque el usuario tiene que rellenar los filtros manualmente."
      );
    }

    if (CONFIG.useEdge) {
      await this.launchEdge();
    } else {
      await this.launchChromium();
    }

    if (!this.browser) {
      throw new Error("No se ha podido inicializar el navegador.");
    }

    this.context = await this.browser.newContext({
      acceptDownloads: true,
      viewport: {
        width: 1600,
        height: 1000
      }
    });

    this.context.setDefaultTimeout(CONFIG.actionTimeoutMs);
    this.context.setDefaultNavigationTimeout(CONFIG.actionTimeoutMs);

    this.page = await this.context.newPage();
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }

  async run(): Promise<void> {
    await this.openPage();
    await this.closeLegalModal();
    await this.setRowsPerPageBeforeUserSearch();
    await this.waitForUserSubmitAndResults();
    await this.ensureResultsPerPageMax();
    await this.processAllPages();
  }

  private async launchEdge(): Promise<void> {
    try {
      this.browser = await chromium.launch({
        channel: "msedge",
        headless: CONFIG.headless,
        slowMo: 200
      });

      logger.info("Navegador iniciado usando Microsoft Edge.");
      return;
    } catch (error) {
      logger.warn(
        `No se pudo iniciar Microsoft Edge automáticamente: ${getErrorMessage(error)}`
      );
    }

    if (!CONFIG.edgePath) {
      throw new Error(
        "No se pudo iniciar Microsoft Edge. Define EDGE_PATH en el archivo .env."
      );
    }

    this.browser = await chromium.launch({
      executablePath: CONFIG.edgePath,
      headless: CONFIG.headless,
      slowMo: 200
    });

    logger.info(`Navegador iniciado usando EDGE_PATH=${CONFIG.edgePath}`);
  }

  private async launchChromium(): Promise<void> {
    this.browser = await chromium.launch({
      headless: CONFIG.headless,
      slowMo: 200
    });

    logger.info("Navegador iniciado usando Chromium de Playwright.");
  }

  private async openPage(): Promise<void> {
    const page = this.getPage();

    logger.info(`Abriendo CGPJ: ${CONFIG.cgpjUrl}`);

    await page.goto(CONFIG.cgpjUrl, {
      waitUntil: "domcontentloaded",
      timeout: CONFIG.actionTimeoutMs
    });

    await page.waitForSelector("#frmBusquedajurisprudencia_TEXT", {
      state: "attached",
      timeout: CONFIG.actionTimeoutMs
    });

    const title = await page.title().catch(() => "");

    logger.info(`Página abierta correctamente. Título: ${title}`);
  }

  private async closeLegalModal(): Promise<void> {
    const page = this.getPage();

    logger.info("Comprobando aviso legal...");

    const closeButton = page.locator(".modal-content button.close").first();

    const visible = await closeButton
      .isVisible({
        timeout: 5000
      })
      .catch(() => false);

    if (!visible) {
      logger.info("No se encontró aviso legal visible.");
      return;
    }

    await closeButton.click({
      force: true
    });

    await sleep(500);

    logger.info("Aviso legal cerrado.");
  }

  private async setRowsPerPageBeforeUserSearch(): Promise<void> {
    const page = this.getPage();

    const rowsPerPage = Math.max(1, CONFIG.cgpjResultsPerPage);

    logger.info(`Configurando resultados por página antes de la búsqueda manual: ${rowsPerPage}`);

    await page.evaluate((value) => {
      const input = document.querySelector<HTMLInputElement>(
        "#frmBusquedajurisprudencia_recordsPerPage"
      );

      if (!input) {
        throw new Error(
          "No se encontró #frmBusquedajurisprudencia_recordsPerPage."
        );
      }

      input.value = String(value);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, rowsPerPage);

    logger.info("El usuario puede rellenar los filtros y pulsar Buscar.");
  }

  private async waitForUserSubmitAndResults(): Promise<void> {
    const page = this.getPage();

    logger.info("==================================================");
    logger.info("ESPERANDO AL USUARIO");
    logger.info("Rellena manualmente los filtros en la web del CGPJ.");
    logger.info("Cuando termines, pulsa el botón Buscar de la propia web.");
    logger.info("El scraper continuará automáticamente cuando detecte resultados.");
    logger.info("==================================================");

    const timeout = CONFIG.userFilterTimeoutMs;

    await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .waitFor({
        state: "attached",
        timeout
      });

    const resultCount = await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .count()
      .catch(() => 0);

    if (resultCount === 0) {
      throw new Error(
        "El usuario pulsó Buscar, pero no se detectaron resultados descargables."
      );
    }

    logger.info(`Búsqueda detectada. Resultados visibles: ${resultCount}`);
  }

  private async ensureResultsPerPageMax(): Promise<void> {
    const page = this.getPage();

    const selectExists = await page
      .locator("#frmFilterjurisprudencia_cboresults")
      .count()
      .then((count) => count > 0)
      .catch(() => false);

    if (!selectExists) {
      logger.warn(
        "No se encontró #frmFilterjurisprudencia_cboresults. Se continúa."
      );
      return;
    }

    const targetValue = String(CONFIG.cgpjResultsPerPage);

    logger.info(`Asegurando resultados por página en pantalla: ${targetValue}`);

    const firstReferenceBefore = await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .getAttribute("data-ref")
      .catch(() => "");

    await page.evaluate((value) => {
      const select = document.querySelector<HTMLSelectElement>(
        "#frmFilterjurisprudencia_cboresults"
      );

      if (!select) {
        return;
      }

      if (select.value !== value) {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));

        const win = window as unknown as {
          ordenar?: (tab: string, reset: boolean) => void;
        };

        if (typeof win.ordenar === "function") {
          win.ordenar("jurisprudencia", true);
        }
      }
    }, targetValue);

    await page
      .waitForFunction(
        (previousReference) => {
          const first = document.querySelector(
            "#jurisprudenciaresults_searchresults .searchresult.doc"
          );

          if (!first) {
            return false;
          }

          const currentReference = first.getAttribute("data-ref") || "";

          return currentReference !== "" && currentReference !== previousReference;
        },
        firstReferenceBefore,
        {
          timeout: CONFIG.actionTimeoutMs
        }
      )
      .catch(() => undefined);

    await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .waitFor({
        state: "attached",
        timeout: CONFIG.actionTimeoutMs
      })
      .catch(() => undefined);

    const resultCount = await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .count()
      .catch(() => 0);

    logger.info(`Resultados visibles tras ajustar página: ${resultCount}`);
  }

  private async processAllPages(): Promise<void> {
    let currentPageNumber = 1;

    while (true) {
      logger.info("==================================================");
      logger.info(`Procesando página ${currentPageNumber}`);
      logger.info("==================================================");

      await this.processCurrentResultsPage(currentPageNumber);

      if (CONFIG.cgpjMaxPages > 0 && currentPageNumber >= CONFIG.cgpjMaxPages) {
        logger.info(`CGPJ_MAX_PAGES=${CONFIG.cgpjMaxPages}. Se detiene el proceso.`);
        break;
      }

      if (
        CONFIG.cgpjMaxResults > 0 &&
        this.totalProcessed >= CONFIG.cgpjMaxResults
      ) {
        logger.info(
          `CGPJ_MAX_RESULTS=${CONFIG.cgpjMaxResults}. Se detiene el proceso.`
        );
        break;
      }

      const hasMoved = await this.goToNextResultsPage(currentPageNumber);

      if (!hasMoved) {
        logger.info("No hay más páginas. Proceso finalizado.");
        break;
      }

      currentPageNumber++;
    }
  }

  private async processCurrentResultsPage(pageNumber: number): Promise<void> {
    const page = this.getPage();

    await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .waitFor({
        state: "attached",
        timeout: CONFIG.actionTimeoutMs
      })
      .catch(() => undefined);

    const totalRows = await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .count();

    logger.info(`Sentencias visibles en página ${pageNumber}: ${totalRows}`);

    const processedRows: SentenciaRow[] = [];

    for (let rowIndex = 0; rowIndex < totalRows; rowIndex++) {
      if (
        CONFIG.cgpjMaxResults > 0 &&
        this.totalProcessed >= CONFIG.cgpjMaxResults
      ) {
        logger.info(
          `CGPJ_MAX_RESULTS=${CONFIG.cgpjMaxResults}. No se procesan más sentencias.`
        );
        break;
      }

      let sentencia: SentenciaRow | undefined;

      try {
        sentencia = await this.extractResultData(rowIndex, pageNumber);

        logger.info("----------------------------------------------");
        logger.info(`Procesando sentencia ${rowIndex + 1}/${totalRows}`);
        logger.info(`Referencia: ${sentencia.referencia}`);
        logger.info(`ROJ: ${sentencia.roj}`);
        logger.info(`Título: ${sentencia.titulo}`);

        if (!CONFIG.cgpjDownloadDocuments) {
          sentencia.descargado = "NO";
          sentencia.archivoDescargado = "";
          sentencia.observaciones = "Descarga desactivada por configuración.";

          processedRows.push(sentencia);
          this.totalProcessed++;

          await sleep(CONFIG.cgpjWaitBetweenRowsMs);
          continue;
        }

        const downloadResult = await cgpjDownloadService.downloadSentencia(
          page,
          sentencia
        );

        sentencia.descargado = downloadResult.status;
        sentencia.archivoDescargado = downloadResult.fileName;
        sentencia.observaciones = downloadResult.observaciones;

        processedRows.push(sentencia);
        this.totalProcessed++;

        await sleep(CONFIG.cgpjWaitBetweenRowsMs);
      } catch (error) {
        const message = getErrorMessage(error);

        logger.error(`Error procesando sentencia ${rowIndex + 1}: ${message}`);

        if (sentencia) {
          sentencia.descargado = "ERROR";
          sentencia.observaciones = message;
          processedRows.push(sentencia);
          this.totalProcessed++;
        }

        await sleep(CONFIG.cgpjWaitBetweenRowsMs);
      }
    }

    if (processedRows.length > 0) {
      await excelService.appendSentenciaRows(processedRows);
      logger.info(`Filas añadidas al Excel: ${processedRows.length}`);
    }
  }

  private async extractResultData(
    rowIndex: number,
    pageNumber: number
  ): Promise<SentenciaRow> {
    const page = this.getPage();

    const row = page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .nth(rowIndex);

    await row.waitFor({
      state: "attached",
      timeout: CONFIG.actionTimeoutMs
    });

    return row.evaluate(
      (item, args) => {
        const cleanText = (value: string | null | undefined): string =>
          (value || "")
            .replace(/\s+/g, " ")
            .replace(/\u00a0/g, " ")
            .trim();

        const getAbsoluteUrl = (value: string | null | undefined): string => {
          const cleanValue = cleanText(value);

          if (!cleanValue || cleanValue === "#") {
            return "";
          }

          try {
            return new URL(cleanValue, window.location.origin).toString();
          } catch {
            return cleanValue;
          }
        };

        const getMetadataByLabel = (label: string): string => {
          const lis = Array.from(item.querySelectorAll(".metadatos li"));

          const found = lis.find((li) => {
            const text = cleanText(li.textContent).toLowerCase();
            return text.startsWith(label.toLowerCase());
          });

          const bold = found?.querySelector("b");

          return cleanText(bold?.textContent);
        };

        const titleLink =
          item.querySelector<HTMLAnchorElement>(
            '.title a[id^="ref-"][href*="/openDocument/"]'
          ) ||
          item.querySelector<HTMLAnchorElement>(
            '.title a[id^="ref-"][data-link*="/openDocument/"]'
          );

        const externalLink = item.querySelector<HTMLAnchorElement>(
          '.title a[data-link*="/openDocument/"]'
        );

        const href = titleLink?.getAttribute("href");
        const dataLink =
          titleLink?.getAttribute("data-link") ||
          externalLink?.getAttribute("data-link");

        const hrefUrl = getAbsoluteUrl(href);
        const dataLinkUrl = getAbsoluteUrl(dataLink);

        const urlDocumento = hrefUrl.includes("/openDocument/")
          ? hrefUrl
          : dataLinkUrl;

        const metadataBolds = Array.from(item.querySelectorAll(".metadatos li b"));

        const summary = item.querySelector<HTMLElement>(
          ".summary[id^='jur-summary']"
        );

        return {
          referencia: cleanText(item.getAttribute("data-ref")),
          database: cleanText(item.getAttribute("data-db")),
          titulo: cleanText(titleLink?.textContent),
          roj: cleanText(titleLink?.getAttribute("data-roj")),
          ecli: cleanText(metadataBolds[0]?.textContent),
          fechaResolucion: cleanText(titleLink?.getAttribute("data-fechares")),
          sala: cleanText(metadataBolds[1]?.textContent),
          numeroResolucion: getMetadataByLabel("Nº de Resolución:"),
          municipio: getMetadataByLabel("Municipio:"),
          ponente: getMetadataByLabel("Ponente:"),
          numeroRecurso: getMetadataByLabel("Nº Recurso:"),
          resumen: cleanText(summary?.textContent).replace(/^RESUMEN:\s*/i, ""),
          urlDocumento,
          pagina: args.pageNumber,
          indiceResultado: args.rowIndex + 1,
          descargado: "PENDIENTE",
          archivoDescargado: "",
          observaciones: "",
          fechaEjecucion: args.fechaEjecucion
        };
      },
      {
        rowIndex,
        pageNumber,
        fechaEjecucion: nowIso()
      }
    );
  }

  private async goToNextResultsPage(currentPageNumber: number): Promise<boolean> {
    const page = this.getPage();

    const totalPages = await this.getTotalPages();

    logger.info(`Página actual: ${currentPageNumber}`);
    logger.info(`Total páginas detectadas: ${totalPages}`);

    if (currentPageNumber >= totalPages) {
      logger.info("La página actual es la última.");
      return false;
    }

    const nextPageNumber = currentPageNumber + 1;

    logger.info(`Saltando a página ${nextPageNumber}...`);

    const firstReferenceBefore = await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .getAttribute("data-ref")
      .catch(() => "");

    await page.evaluate((targetPage) => {
      const win = window as unknown as {
        goToPage?: (tab: string, page: number | string) => void;
      };

      if (typeof win.goToPage !== "function") {
        throw new Error("No existe la función global goToPage en la página.");
      }

      win.goToPage("jurisprudencia", targetPage);
    }, nextPageNumber);

    await page
      .waitForFunction(
        (previousReference) => {
          const first = document.querySelector(
            "#jurisprudenciaresults_searchresults .searchresult.doc"
          );

          if (!first) {
            return false;
          }

          const currentReference = first.getAttribute("data-ref") || "";

          return currentReference !== previousReference;
        },
        firstReferenceBefore,
        {
          timeout: CONFIG.actionTimeoutMs
        }
      )
      .catch(() => undefined);

    await page
      .locator("#jurisprudenciaresults_searchresults .searchresult.doc")
      .first()
      .waitFor({
        state: "attached",
        timeout: CONFIG.actionTimeoutMs
      });

    await sleep(1000);

    return true;
  }

  private async getTotalPages(): Promise<number> {
    const page = this.getPage();

    const text = await page
      .locator("#jurisprudenciaresults_toppagination li.total span")
      .last()
      .innerText()
      .catch(() => "");

    const match = text.match(/de\s+(\d+)/i);

    if (!match) {
      return 1;
    }

    const parsed = Number(match[1]);

    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }

  private getPage(): Page {
    if (!this.page) {
      throw new Error("La página de Playwright no está inicializada.");
    }

    return this.page;
  }
}