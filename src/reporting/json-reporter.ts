import fs from 'node:fs/promises';
import path from 'node:path';
import type { AuditReport } from '../types.js';

export async function writeJsonReport(report: AuditReport): Promise<string> {
  const file = path.join(report.outputDir, 'report.json');
  await fs.writeFile(file, JSON.stringify(report, null, 2), 'utf8');
  return file;
}
