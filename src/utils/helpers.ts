import fs from "fs";
import { PATHS } from "../config/config";

export function ensureRuntimeFolders(): void {
  fs.mkdirSync(PATHS.outputDir, { recursive: true });
  fs.mkdirSync(PATHS.cgpjDownloadDir, { recursive: true });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function safeFileName(value: string): string {
  const clean = value
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!clean) {
    return `archivo_${Date.now()}`;
  }

  return clean.slice(0, 200);
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.stack || error.message;
  }

  return String(error);
}