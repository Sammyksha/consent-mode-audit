import type { AuditReport } from '../types.js';
import { writeJsonReport } from './json-reporter.js';
import { writeMarkdownReport } from './markdown-reporter.js';
import { writeHtmlReport } from './html-reporter.js';

export async function writeAllReports(report: AuditReport): Promise<{
  json: string;
  md: string;
  html: string;
}> {
  const [json, md, html] = await Promise.all([
    writeJsonReport(report),
    writeMarkdownReport(report),
    writeHtmlReport(report),
  ]);
  return { json, md, html };
}
