export interface CompatAuditIssue {
  rule: string;
  file: string;
  snippet: string;
}

export interface CompatAuditSummary {
  jsFilesScanned: number;
  cssFilesScanned: number;
  srcFilesScanned: number;
  entryFile: string | null;
  qrBootFileCount: number;
  qrBootUncompressedBytes: number;
  qrBootFiles: string[];
}

export function auditJsAst(code: string, filename?: string): CompatAuditIssue[];
export function auditEs5Script(code: string, filename?: string): CompatAuditIssue[];
export function auditCss(css: string, filename?: string): CompatAuditIssue[];
export function auditIndexHtml(
  html: string,
  entryJsCode?: string,
  filename?: string,
): { issues: CompatAuditIssue[]; preloadedDeps: string[] };
export function auditCaddyfile(content: string, filename?: string): CompatAuditIssue[];
export function auditSourceRuntimeApis(
  fileEntries: Array<{ path: string; content: string }>,
): CompatAuditIssue[];
export function runFullCompatAudit(options?: {
  webAppDir?: string;
  repoRoot?: string;
}): { issues: CompatAuditIssue[]; summary: CompatAuditSummary };
