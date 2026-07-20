import fs from "fs";
import path from "path";
import { BrowserContext, Download, Page, Response } from "playwright";
import { CONFIG, PATHS } from "../config/config";
import { DownloadedSentencia, SentenciaRow } from "../models/sentencia.model";
import { getErrorMessage, safeFileName, sleep } from "../utils/helpers";
import { logger } from "./logger.service";

export class CgpjDownloadService {
  async downloadSentencia(
    page: Page,
    sentencia: SentenciaRow
  ): Promise<DownloadedSentencia> {
    fs.mkdirSync(PATHS.cgpjDownloadDir, { recursive: true });

    if (!sentencia.urlDocumento) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: "La sentencia no tiene URL de documento."
      };
    }

    const finalFileName = this.buildFileName(sentencia);
    const finalPath = path.join(PATHS.cgpjDownloadDir, finalFileName);

    if (this.fileAlreadyExists(finalPath)) {
      logger.info(`La sentencia ya existe. No se vuelve a descargar: ${finalPath}`);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones: "Archivo ya existente. No se volvió a descargar."
      };
    }

    try {
      logger.info(`Descargando sentencia: ${sentencia.roj || sentencia.referencia}`);
      logger.info(`URL documento: ${sentencia.urlDocumento}`);

      const directResult = await this.tryDirectPdfDownload(
        page.context(),
        sentencia.urlDocumento,
        finalPath,
        finalFileName
      );

      if (directResult.status === "SI") {
        return directResult;
      }

      logger.warn(
        `openDocument no devolvió PDF directo. Se intenta con navegador. Motivo: ${directResult.observaciones}`
      );

      const browserResult = await this.tryBrowserDownload(
        page.context(),
        sentencia.urlDocumento,
        finalPath,
        finalFileName
      );

      return browserResult;
    } catch (error) {
      const message = getErrorMessage(error);

      logger.error(
        `Error descargando sentencia ${sentencia.roj || sentencia.referencia}: ${message}`
      );

      return {
        status: "ERROR",
        fileName: "",
        observaciones: message
      };
    }
  }

  private async tryDirectPdfDownload(
    context: BrowserContext,
    url: string,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      const response = await context.request.get(url, {
        timeout: CONFIG.downloadTimeoutMs
      });

      if (!response.ok()) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: `Respuesta HTTP no válida: ${response.status()} ${response.statusText()}`
        };
      }

      const contentType = response.headers()["content-type"] || "";
      const buffer = await response.body();

      if (!this.isPdfBuffer(buffer, contentType)) {
        return {
          status: "NO",
          fileName: "",
          observaciones: `La URL no devolvió PDF directo. Content-Type: ${contentType || "vacío"}`
        };
      }

      fs.writeFileSync(finalPath, buffer);
      this.validateDownloadedFile(finalPath);

      logger.info(`Sentencia descargada por petición directa: ${finalPath}`);

      await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones: "Descargado correctamente por petición directa."
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async tryBrowserDownload(
    context: BrowserContext,
    url: string,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    const documentPage = await context.newPage();

    try {
      logger.info("Abriendo página intermedia del documento...");

      const pdfResponse = await this.gotoAndCapturePdfResponse(documentPage, url);

      if (pdfResponse) {
        const responseResult = await this.savePdfResponse(
          pdfResponse,
          finalPath,
          finalFileName,
          "Descargado correctamente capturando respuesta PDF al abrir openDocument."
        );

        if (responseResult.status === "SI") {
          return responseResult;
        }
      }

      const embeddedPdfUrl = await this.findEmbeddedPdfUrl(documentPage);

      if (embeddedPdfUrl) {
        logger.info(`URL PDF embebida detectada: ${embeddedPdfUrl}`);

        const embeddedResult = await this.tryDirectPdfDownload(
          context,
          embeddedPdfUrl,
          finalPath,
          finalFileName
        );

        if (embeddedResult.status === "SI") {
          return {
            ...embeddedResult,
            observaciones: "Descargado correctamente desde URL PDF embebida."
          };
        }

        logger.warn(
          `No se pudo descargar desde URL PDF embebida. Motivo: ${embeddedResult.observaciones}`
        );
      }

      const internalDownloadUrl = await this.findDownloadUrlInHtml(documentPage);

      if (internalDownloadUrl) {
        logger.info(`Enlace interno de descarga detectado: ${internalDownloadUrl}`);

        const internalResult = await this.tryDirectPdfDownload(
          context,
          internalDownloadUrl,
          finalPath,
          finalFileName
        );

        if (internalResult.status === "SI") {
          return {
            ...internalResult,
            observaciones: "Descargado correctamente desde enlace interno."
          };
        }

        logger.warn(
          `No se pudo descargar desde enlace interno por petición directa. Motivo: ${internalResult.observaciones}`
        );
      }

      const clickResult = await this.tryClickDownload(documentPage, finalPath, finalFileName);

      if (clickResult.status === "SI") {
        return clickResult;
      }

      const printResult = await this.trySavePageAsPdf(documentPage, finalPath, finalFileName);

      if (printResult.status === "SI") {
        return printResult;
      }

      return {
        status: "ERROR",
        fileName: "",
        observaciones:
          `No se encontró forma válida de descargar el PDF. Último intento: ${clickResult.observaciones}`
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    } finally {
      await documentPage.close().catch(() => undefined);
    }
  }

  private async gotoAndCapturePdfResponse(
    page: Page,
    url: string
  ): Promise<Response | undefined> {
    const pdfResponses: Response[] = [];

    const onResponse = async (response: Response): Promise<void> => {
      try {
        const contentType = response.headers()["content-type"] || "";
        const responseUrl = response.url().toLowerCase();

        if (
          contentType.toLowerCase().includes("pdf") ||
          responseUrl.includes(".pdf") ||
          responseUrl.includes("download") ||
          responseUrl.includes("document")
        ) {
          pdfResponses.push(response);
        }
      } catch {
        // Se ignoran respuestas que no puedan inspeccionarse.
      }
    };

    page.on("response", onResponse);

    try {
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: CONFIG.actionTimeoutMs
      });

      await page
        .waitForLoadState("networkidle", {
          timeout: CONFIG.actionTimeoutMs
        })
        .catch(() => undefined);

      for (const response of pdfResponses) {
        const contentType = response.headers()["content-type"] || "";

        try {
          const buffer = await response.body();

          if (this.isPdfBuffer(buffer, contentType)) {
            return response;
          }
        } catch {
          // Algunas respuestas no permiten body. Se continúa.
        }
      }

      return undefined;
    } finally {
      page.off("response", onResponse);
    }
  }

  private async savePdfResponse(
    response: Response,
    finalPath: string,
    finalFileName: string,
    observaciones: string
  ): Promise<DownloadedSentencia> {
    try {
      const buffer = await response.body();
      const contentType = response.headers()["content-type"] || "";

      if (!this.isPdfBuffer(buffer, contentType)) {
        return {
          status: "NO",
          fileName: "",
          observaciones: `La respuesta capturada no era PDF. Content-Type: ${contentType || "vacío"}`
        };
      }

      fs.writeFileSync(finalPath, buffer);
      this.validateDownloadedFile(finalPath);

      logger.info(`Sentencia descargada capturando respuesta PDF: ${finalPath}`);

      await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async findEmbeddedPdfUrl(page: Page): Promise<string> {
    return page.evaluate(() => {
      const toAbsoluteUrl = (value: string | null | undefined): string => {
        const cleanValue = (value || "").trim();

        if (!cleanValue || cleanValue === "#") {
          return "";
        }

        try {
          return new URL(cleanValue, window.location.origin).toString();
        } catch {
          return cleanValue;
        }
      };

      const candidates: string[] = [];

      const iframeElements = Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[src]"));
      const embedElements = Array.from(document.querySelectorAll<HTMLEmbedElement>("embed[src]"));
      const objectElements = Array.from(document.querySelectorAll<HTMLObjectElement>("object[data]"));

      for (const iframe of iframeElements) {
        candidates.push(toAbsoluteUrl(iframe.getAttribute("src")));
      }

      for (const embed of embedElements) {
        candidates.push(toAbsoluteUrl(embed.getAttribute("src")));
      }

      for (const objectElement of objectElements) {
        candidates.push(toAbsoluteUrl(objectElement.getAttribute("data")));
      }

      const selected = candidates.find((candidate) => {
        const lower = candidate.toLowerCase();

        return (
          lower.includes(".pdf") ||
          lower.includes("download") ||
          lower.includes("document") ||
          lower.includes("retrieve") ||
          lower.includes("show") ||
          lower.includes("blob")
        );
      });

      return selected || "";
    });
  }

  private async findDownloadUrlInHtml(page: Page): Promise<string> {
    return page.evaluate(() => {
      const cleanText = (value: string | null | undefined): string =>
        (value || "").replace(/\s+/g, " ").trim();

      const toAbsoluteUrl = (value: string | null | undefined): string => {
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

      const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));

      const anchorCandidates = anchors
        .map((anchor) => {
          const text = cleanText(anchor.textContent).toLowerCase();
          const title = cleanText(anchor.getAttribute("title")).toLowerCase();
          const aria = cleanText(anchor.getAttribute("aria-label")).toLowerCase();
          const href = toAbsoluteUrl(anchor.getAttribute("href"));
          const hrefLower = href.toLowerCase();

          const textLooksLikeDownload =
            text.includes("descargar") ||
            text.includes("descarga") ||
            text.includes("resolución") ||
            text.includes("resolucion") ||
            title.includes("descargar") ||
            title.includes("descarga") ||
            aria.includes("descargar") ||
            aria.includes("descarga");

          const hrefLooksLikeDocument =
            hrefLower.includes("download") ||
            hrefLower.includes("descarga") ||
            hrefLower.includes("document") ||
            hrefLower.includes("pdf") ||
            hrefLower.includes("retrieve") ||
            hrefLower.includes("show");

          return {
            href,
            score: Number(textLooksLikeDownload) + Number(hrefLooksLikeDocument)
          };
        })
        .filter((candidate) => candidate.href && candidate.score > 0)
        .sort((a, b) => b.score - a.score);

      if (anchorCandidates.length > 0) {
        return anchorCandidates[0].href;
      }

      const html = document.documentElement.innerHTML;

      const urlRegexes = [
        /[^"']*download[^"']*["']/gi,
        /[^"']*descarga[^"']*["']/gi,
        /[^"']*document[^"']*["']/gi,
        /[^"']*retrieve[^"']*["']/gi,
        /[^"']*\.pdf[^"']*["']/gi
      ];

      for (const regex of urlRegexes) {
        const matches = Array.from(html.matchAll(regex));

        for (const match of matches) {
          const candidate = toAbsoluteUrl(match[1]);

          if (candidate) {
            return candidate;
          }
        }
      }

      return "";
    });
  }

  private async tryClickDownload(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    const selectors = [
      "a:has-text('Descargar')",
      "a:has-text('descargar')",
      "a:has-text('Descarga')",
      "a:has-text('descarga')",
      "a:has-text('resolución')",
      "a:has-text('resolucion')",
      "button:has-text('Descargar')",
      "button:has-text('descargar')",
      "button:has-text('Descarga')",
      "button:has-text('descarga')",
      "[title*='Descargar']",
      "[title*='descargar']",
      "[aria-label*='Descargar']",
      "[aria-label*='descargar']",
      "#save",
      "cr-icon-button#save"
    ];

    for (const selector of selectors) {
      const locator = page.locator(selector).first();

      const count = await locator.count().catch(() => 0);

      if (count === 0) {
        continue;
      }

      const visible = await locator.isVisible().catch(() => false);

      if (!visible) {
        continue;
      }

      try {
        logger.info(`Intentando descargar haciendo click en selector: ${selector}`);

        const downloadPromise = page.waitForEvent("download", {
          timeout: CONFIG.downloadTimeoutMs
        });

        await locator.click({
          force: true
        });

        const download = await downloadPromise;

        await this.savePlaywrightDownload(download, finalPath);

        logger.info(`Sentencia descargada por click: ${finalPath}`);

        await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

        return {
          status: "SI",
          fileName: finalFileName,
          observaciones: `Descargado correctamente mediante click en: ${selector}`
        };
      } catch (error) {
        logger.warn(
          `No se pudo descargar haciendo click en ${selector}. Motivo: ${getErrorMessage(error)}`
        );
      }
    }

    const shadowResult = await this.tryClickChromePdfViewerSaveButton(
      page,
      finalPath,
      finalFileName
    );

    if (shadowResult.status === "SI") {
      return shadowResult;
    }

    return {
      status: "ERROR",
      fileName: "",
      observaciones:
        "No se encontró ningún enlace o botón visible de descarga en HTML normal ni en el visor PDF."
    };
  }

  private async tryClickChromePdfViewerSaveButton(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      const canTryPdfViewer = await page.evaluate(() => {
        return Boolean(
          document.querySelector("pdf-viewer") ||
            document.querySelector("embed[type='application/pdf']") ||
            document.querySelector("iframe") ||
            document.querySelector("cr-icon-button#save")
        );
      });

      if (!canTryPdfViewer) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: "No se detectó visor PDF de Chromium/Edge."
        };
      }

      logger.info("Intentando localizar botón de descarga dentro del visor PDF...");

      const downloadPromise = page.waitForEvent("download", {
        timeout: CONFIG.downloadTimeoutMs
      });

      const clicked = await page.evaluate(() => {
        const clickElement = (element: Element | null | undefined): boolean => {
          if (!element) {
            return false;
          }

          const htmlElement = element as HTMLElement;
          htmlElement.click();
          return true;
        };

        const directSave = document.querySelector("cr-icon-button#save");

        if (clickElement(directSave)) {
          return true;
        }

        const pdfViewer = document.querySelector("pdf-viewer") as HTMLElement | null;
        const pdfViewerShadow = pdfViewer?.shadowRoot;

        const toolbar =
          pdfViewerShadow?.querySelector("viewer-toolbar") ||
          pdfViewerShadow?.querySelector("viewer-pdf-toolbar");

        const toolbarShadow = (toolbar as HTMLElement | null)?.shadowRoot;

        const toolbarSave =
          toolbarShadow?.querySelector("cr-icon-button#save") ||
          toolbarShadow?.querySelector("#save");

        if (clickElement(toolbarSave)) {
          return true;
        }

        const downloads =
          pdfViewerShadow?.querySelectorAll("cr-icon-button, viewer-download-controls") || [];

        for (const candidate of Array.from(downloads)) {
          const id = candidate.getAttribute("id") || "";
          const title = candidate.getAttribute("title") || "";
          const aria = candidate.getAttribute("aria-label") || "";

          const text = `${id} ${title} ${aria}`.toLowerCase();

          if (text.includes("save") || text.includes("descargar") || text.includes("download")) {
            if (clickElement(candidate)) {
              return true;
            }
          }
        }

        return false;
      });

      if (!clicked) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: "No se pudo pulsar el botón de descarga del visor PDF."
        };
      }

      const download = await downloadPromise;

      await this.savePlaywrightDownload(download, finalPath);

      logger.info(`Sentencia descargada desde visor PDF: ${finalPath}`);

      await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones: "Descargado correctamente desde el visor PDF."
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async trySavePageAsPdf(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      const pageText = await page.locator("body").innerText().catch(() => "");

      if (!pageText || pageText.length < 200) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: "No se guardó como PDF porque la página no parecía contener sentencia."
        };
      }

      const title = await page.title().catch(() => "");

      const looksLikeJudgment =
        pageText.toLowerCase().includes("roj") ||
        pageText.toLowerCase().includes("ecli") ||
        pageText.toLowerCase().includes("antecedentes") ||
        pageText.toLowerCase().includes("fundamentos") ||
        pageText.toLowerCase().includes("fallo") ||
        title.toLowerCase().includes("consejo general del poder judicial");

      if (!looksLikeJudgment) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones:
            "No se guardó como PDF porque la página intermedia no parecía ser el contenido completo de una sentencia."
        };
      }

      logger.warn(
        "No se encontró descarga directa. Se guarda la página de la sentencia como PDF desde el navegador."
      );

      await page.pdf({
        path: finalPath,
        format: "A4",
        printBackground: true,
        margin: {
          top: "12mm",
          right: "12mm",
          bottom: "12mm",
          left: "12mm"
        }
      });

      this.validateDownloadedFile(finalPath);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones:
          "No se encontró PDF descargable. Se guardó la página abierta como PDF."
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async savePlaywrightDownload(download: Download, finalPath: string): Promise<void> {
    await download.saveAs(finalPath);
    this.validateDownloadedFile(finalPath);
  }

  private isPdfBuffer(buffer: Buffer, contentType: string): boolean {
    const isPdfByContentType = contentType.toLowerCase().includes("pdf");
    const isPdfBySignature = buffer.subarray(0, 4).toString("utf8") === "%PDF";

    return isPdfByContentType || isPdfBySignature;
  }

  private validateDownloadedFile(filePath: string): void {
    if (!fs.existsSync(filePath)) {
      throw new Error(`El archivo no existe después de guardarlo: ${filePath}`);
    }

    const stats = fs.statSync(filePath);

    if (stats.size === 0) {
      throw new Error(`El archivo descargado está vacío: ${filePath}`);
    }
  }

  private fileAlreadyExists(filePath: string): boolean {
    if (!fs.existsSync(filePath)) {
      return false;
    }

    const stats = fs.statSync(filePath);

    return stats.size > 0;
  }

  private buildFileName(sentencia: SentenciaRow): string {
    const referencia = sentencia.referencia || "SIN_REFERENCIA";
    const roj = sentencia.roj || "SIN_ROJ";
    const ecli = sentencia.ecli || "SIN_ECLI";

    return safeFileName(`${referencia}_${roj}_${ecli}.pdf`);
  }
}

export const cgpjDownloadService = new CgpjDownloadService();