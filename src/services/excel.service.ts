import fs from "fs";
import ExcelJS from "exceljs";
import { PATHS } from "../config/config";
import { SentenciaRow } from "../models/sentencia.model";
import { sleep } from "../utils/helpers";
import { logger } from "./logger.service";

export class ExcelService {
  async appendSentenciaRows(rows: SentenciaRow[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }

    const workbook = new ExcelJS.Workbook();

    let sheet: ExcelJS.Worksheet;

    if (fs.existsSync(PATHS.cgpjExcelPath)) {
      await workbook.xlsx.readFile(PATHS.cgpjExcelPath);

      const existingSheet = workbook.getWorksheet("Sentencias CGPJ");

      if (existingSheet) {
        sheet = existingSheet;
      } else {
        sheet = workbook.addWorksheet("Sentencias CGPJ");
        this.configureSentenciasSheet(sheet);
      }
    } else {
      sheet = workbook.addWorksheet("Sentencias CGPJ");
      this.configureSentenciasSheet(sheet);
    }

    if (sheet.columnCount === 0) {
      this.configureSentenciasSheet(sheet);
    }

    for (const row of rows) {
      sheet.addRow({
        referencia: row.referencia,
        database: row.database,
        titulo: row.titulo,
        roj: row.roj,
        ecli: row.ecli,
        fechaResolucion: row.fechaResolucion,
        sala: row.sala,
        numeroResolucion: row.numeroResolucion,
        municipio: row.municipio,
        ponente: row.ponente,
        numeroRecurso: row.numeroRecurso,
        resumen: row.resumen,
        urlDocumento: row.urlDocumento,
        pagina: row.pagina,
        indiceResultado: row.indiceResultado,
        descargado: row.descargado,
        archivoDescargado: row.archivoDescargado,
        observaciones: row.observaciones,
        fechaEjecucion: row.fechaEjecucion
      });
    }

    await this.writeFileWithRetry(workbook);
  }

  private async writeFileWithRetry(workbook: ExcelJS.Workbook): Promise<void> {
    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await workbook.xlsx.writeFile(PATHS.cgpjExcelPath);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        logger.warn(
          `No se pudo escribir el Excel. Intento ${attempt}/${maxAttempts}. Motivo: ${message}`
        );

        if (attempt === maxAttempts) {
          throw error;
        }

        await sleep(1500);
      }
    }
  }

  private configureSentenciasSheet(sheet: ExcelJS.Worksheet): void {
    sheet.columns = [
      { header: "referencia", key: "referencia", width: 18 },
      { header: "database", key: "database", width: 12 },
      { header: "titulo", key: "titulo", width: 80 },
      { header: "roj", key: "roj", width: 24 },
      { header: "ecli", key: "ecli", width: 35 },
      { header: "fechaResolucion", key: "fechaResolucion", width: 18 },
      { header: "sala", key: "sala", width: 35 },
      { header: "numeroResolucion", key: "numeroResolucion", width: 22 },
      { header: "municipio", key: "municipio", width: 22 },
      { header: "ponente", key: "ponente", width: 45 },
      { header: "numeroRecurso", key: "numeroRecurso", width: 22 },
      { header: "resumen", key: "resumen", width: 120 },
      { header: "urlDocumento", key: "urlDocumento", width: 120 },
      { header: "pagina", key: "pagina", width: 10 },
      { header: "indiceResultado", key: "indiceResultado", width: 18 },
      { header: "descargado", key: "descargado", width: 18 },
      { header: "archivoDescargado", key: "archivoDescargado", width: 80 },
      { header: "observaciones", key: "observaciones", width: 100 },
      { header: "fechaEjecucion", key: "fechaEjecucion", width: 30 }
    ];

    sheet.getRow(1).font = {
      bold: true
    };

    sheet.views = [
      {
        state: "frozen",
        ySplit: 1
      }
    ];
  }
}

export const excelService = new ExcelService();