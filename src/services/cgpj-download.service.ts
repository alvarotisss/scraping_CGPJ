import fs from "fs";
import path from "path";
import { Download, Page } from "playwright";
import { CONFIG, PATHS } from "../config/config";
import { DownloadedSentencia, SentenciaRow } from "../models/sentencia.model";
import { getErrorMessage, safeFileName, sleep } from "../utils/helpers";
import { logger } from "./logger.service";

const DOCUMENT_READY_TIMEOUT_MS = 60000;
const DOCUMENT_EXTRA_WAIT_MS = 3500;

export class CgpjDownloadService {
  async downloadSentenciaFromDocumentPage(
    documentPage: Page,
    sentencia: SentenciaRow
  ): Promise<DownloadedSentencia> {
    fs.mkdirSync(PATHS.cgpjDownloadDir, { recursive: true });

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
      logger.info("Esperando a que cargue correctamente la ventana del documento...");

      await this.waitForDocumentReady(documentPage);

      await sleep(DOCUMENT_EXTRA_WAIT_MS);

      const embeddedResult = await this.tryDownloadFromEmbeddedDocument(
        documentPage,
        finalPath,
        finalFileName
      );

      if (embeddedResult.status === "SI") {
        return embeddedResult;
      }

      logger.warn(
        `No se pudo descargar desde embed/iframe/object. Motivo: ${embeddedResult.observaciones}`
      );

      const clickResult = await this.tryClickDownloadButton(
        documentPage,
        finalPath,
        finalFileName
      );

      if (clickResult.status === "SI") {
        return clickResult;
      }

      return {
        status: "ERROR",
        fileName: "",
        observaciones: clickResult.observaciones
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async waitForDocumentReady(page: Page): Promise<void> {
    await page
      .waitForLoadState("domcontentloaded", {
        timeout: CONFIG.actionTimeoutMs
      })
      .catch(() => undefined);

    await page
      .waitForLoadState("networkidle", {
        timeout: 20000
      })
      .catch(() => undefined);

    await page
      .waitForFunction(
        () => {
          const hasEmbed = Boolean(document.querySelector("embed[src]"));
          const hasIframe = Boolean(document.querySelector("iframe[src]"));
          const hasObject = Boolean(document.querySelector("object[data]"));

          const hasChromePdfViewer =
            Boolean(document.querySelector("pdf-viewer")) ||
            Boolean(document.querySelector("cr-icon-button#save"));

          const hasDownloadButton =
            Boolean(document.querySelector("[title*='Descargar']")) ||
            Boolean(document.querySelector("[aria-label*='Descargar']")) ||
            Boolean(document.querySelector("#save"));

          const bodyText = document.body?.innerText?.toLowerCase() || "";

          const hasJudgmentText =
            bodyText.includes("roj") ||
            bodyText.includes("ecli") ||
            bodyText.includes("antecedentes") ||
            bodyText.includes("fundamentos") ||
            bodyText.includes("fallo") ||
            bodyText.includes("descargar");

          return (
            hasEmbed ||
            hasIframe ||
            hasObject ||
            hasChromePdfViewer ||
            hasDownloadButton ||
            hasJudgmentText
          );
        },
        undefined,
        {
          timeout: DOCUMENT_READY_TIMEOUT_MS
        }
      )
      .catch(() => {
        logger.warn(
          "No se detectó una señal clara de documento cargado. Se intentará descargar igualmente."
        );
      });

    const state = await page
      .evaluate(() => {
        const bodyText = document.body?.innerText || "";

        return {
          title: document.title,
          url: window.location.href,
          bodyLength: bodyText.length,
          hasPdfViewer: Boolean(document.querySelector("pdf-viewer")),
          hasSaveButton: Boolean(document.querySelector("cr-icon-button#save")),
          iframeCount: document.querySelectorAll("iframe[src]").length,
          embedCount: document.querySelectorAll("embed[src]").length,
          objectCount: document.querySelectorAll("object[data]").length,
          anchorCount: document.querySelectorAll("a[href]").length,
          embedSrc: document.querySelector("embed[src]")?.getAttribute("src") || "",
          iframeSrc: document.querySelector("iframe[src]")?.getAttribute("src") || "",
          objectData:
            document.querySelector("object[data]")?.getAttribute("data") || ""
        };
      })
      .catch(() => undefined);

    logger.info(`Estado de la ventana del documento: ${JSON.stringify(state)}`);
  }

  private async tryDownloadFromEmbeddedDocument(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      const candidateUrls = await page.evaluate(() => {
        const toAbsoluteUrl = (value: string | null | undefined): string => {
          const cleanValue = (value || "").trim();

          if (!cleanValue || cleanValue === "#") {
            return "";
          }

          try {
            return new URL(cleanValue, window.location.href).toString();
          } catch {
            return cleanValue;
          }
        };

        const values: string[] = [];

        const embedSrc = document.querySelector("embed[src]")?.getAttribute("src");
        const iframeSrc = document.querySelector("iframe[src]")?.getAttribute("src");
        const objectData = document.querySelector("object[data]")?.getAttribute("data");

        values.push(toAbsoluteUrl(embedSrc));
        values.push(toAbsoluteUrl(iframeSrc));
        values.push(toAbsoluteUrl(objectData));
        values.push(window.location.href);

        return Array.from(new Set(values.filter(Boolean)));
      });

      logger.info(`URLs candidatas del documento embebido: ${JSON.stringify(candidateUrls)}`);

      for (const candidateUrl of candidateUrls) {
        const result = await this.downloadPdfByRequest(
          page,
          candidateUrl,
          finalPath,
          finalFileName
        );

        if (result.status === "SI") {
          return result;
        }

        logger.warn(
          `No se pudo descargar desde URL candidata ${candidateUrl}. Motivo: ${result.observaciones}`
        );
      }

      return {
        status: "ERROR",
        fileName: "",
        observaciones:
          "No se encontró ninguna URL embebida válida que devolviera un PDF."
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async downloadPdfByRequest(
    page: Page,
    url: string,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      logger.info(`Intentando descargar PDF por request desde: ${url}`);

      const response = await page.context().request.get(url, {
        timeout: CONFIG.downloadTimeoutMs,
        headers: {
          Accept: "application/pdf,application/octet-stream,*/*",
          Referer: page.url()
        }
      });

      if (!response.ok()) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: `HTTP no válido: ${response.status()} ${response.statusText()}`
        };
      }

      const contentType = response.headers()["content-type"] || "";
      const buffer = await response.body();

      if (!this.isPdfBuffer(buffer, contentType)) {
        return {
          status: "ERROR",
          fileName: "",
          observaciones: `La respuesta no era PDF. Content-Type: ${contentType || "vacío"}`
        };
      }

      fs.writeFileSync(finalPath, buffer);

      this.validateDownloadedFile(finalPath);

      logger.info(`Sentencia descargada correctamente desde documento embebido: ${finalPath}`);

      await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

      return {
        status: "SI",
        fileName: finalFileName,
        observaciones: "Descargado correctamente desde documento embebido."
      };
    } catch (error) {
      return {
        status: "ERROR",
        fileName: "",
        observaciones: getErrorMessage(error)
      };
    }
  }

  private async tryClickDownloadButton(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    const normalSelectors = [
      "cr-icon-button#save",
      "#save",
      "[title='Descargar']",
      "[title*='Descargar']",
      "[aria-label='Descargar']",
      "[aria-label*='Descargar']",
      "a:has-text('Descargar')",
      "a:has-text('descargar')",
      "button:has-text('Descargar')",
      "button:has-text('descargar')"
    ];

    for (const selector of normalSelectors) {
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
        logger.info(`Intentando descargar haciendo click en: ${selector}`);

        const downloadPromise = page.waitForEvent("download", {
          timeout: CONFIG.downloadTimeoutMs
        });

        await locator.click({
          force: true
        });

        const download = await downloadPromise;

        await this.saveDownload(download, finalPath);

        logger.info(`Sentencia descargada correctamente: ${finalPath}`);

        await sleep(CONFIG.cgpjWaitBetweenDownloadsMs);

        return {
          status: "SI",
          fileName: finalFileName,
          observaciones: `Descargado correctamente haciendo click en ${selector}.`
        };
      } catch (error) {
        logger.warn(
          `No se pudo descargar haciendo click en ${selector}. Motivo: ${getErrorMessage(error)}`
        );
      }
    }

    const shadowResult = await this.tryClickPdfViewerShadowDownload(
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
        "No se encontró ni se pudo pulsar el botón de descarga en la ventana del documento."
    };
  }

  private async tryClickPdfViewerShadowDownload(
    page: Page,
    finalPath: string,
    finalFileName: string
  ): Promise<DownloadedSentencia> {
    try {
      logger.info("Intentando descargar desde el visor PDF mediante Shadow DOM...");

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

        const directSave =
          document.querySelector("cr-icon-button#save") ||
          document.querySelector("#save");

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
          toolbarShadow?.querySelector("#save") ||
          toolbarShadow?.querySelector("[title='Descargar']") ||
          toolbarShadow?.querySelector("[aria-label='Descargar']");

        if (clickElement(toolbarSave)) {
          return true;
        }

        const candidates = [
          ...Array.from(document.querySelectorAll("cr-icon-button")),
          ...Array.from(pdfViewerShadow?.querySelectorAll("cr-icon-button") || []),
          ...Array.from(toolbarShadow?.querySelectorAll("cr-icon-button") || [])
        ];

        for (const candidate of candidates) {
          const id = candidate.getAttribute("id") || "";
          const title = candidate.getAttribute("title") || "";
          const aria = candidate.getAttribute("aria-label") || "";

          const text = `${id} ${title} ${aria}`.toLowerCase();

          if (
            text.includes("save") ||
            text.includes("descargar") ||
            text.includes("download")
          ) {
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
          observaciones:
            "No se pudo localizar el botón de descarga dentro del visor PDF."
        };
      }

      const download = await downloadPromise;

      await this.saveDownload(download, finalPath);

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

  private async saveDownload(download: Download, finalPath: string): Promise<void> {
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