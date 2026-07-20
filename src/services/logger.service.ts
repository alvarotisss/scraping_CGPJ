import fs from "fs";
import { PATHS } from "../config/config";
import { nowIso } from "../utils/helpers";

export class LoggerService {
  info(message: string): void {
    this.write("INFO", message);
  }

  warn(message: string): void {
    this.write("WARN", message);
  }

  error(message: string): void {
    this.write("ERROR", message);
  }

  private write(level: string, message: string): void {
    const line = `[${nowIso()}] [${level}] ${message}`;

    console.log(line);

    fs.appendFileSync(PATHS.logPath, line + "\n", {
      encoding: "utf8"
    });
  }
}

export const logger = new LoggerService();