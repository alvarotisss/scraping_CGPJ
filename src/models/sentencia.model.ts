export type DownloadStatus = "PENDIENTE" | "SI" | "NO" | "ERROR";

export type Jurisdiccion =
  | "CIVIL"
  | "PENAL"
  | "CONTENCIOSO"
  | "SOCIAL"
  | "MILITAR"
  | "ESPECIAL";

export type TipoResolucion =
  | "AUTO"
  | "AUTO ACLARATORIO"
  | "AUTO RECURSO"
  | "AUTO ADMISION"
  | "AUTO INADMISION"
  | "AUTO OTROS"
  | "SENTENCIA"
  | "SENTENCIA CASACION"
  | "SENTENCIA OTRAS"
  | "ACUERDO";

export interface CgpjSearchParams {
  textoLibre: string;
  jurisdicciones: string[];
  tiposResolucion: string[];
  tiposOrgano: string[];
}

export interface SentenciaRow {
  referencia: string;
  database: string;
  titulo: string;
  roj: string;
  ecli: string;
  fechaResolucion: string;
  sala: string;
  numeroResolucion: string;
  municipio: string;
  ponente: string;
  numeroRecurso: string;
  resumen: string;
  urlDocumento: string;
  pagina: number;
  indiceResultado: number;
  descargado: DownloadStatus;
  archivoDescargado: string;
  observaciones: string;
  fechaEjecucion: string;
}

export interface DownloadedSentencia {
  status: DownloadStatus;
  fileName: string;
  observaciones: string;
}
