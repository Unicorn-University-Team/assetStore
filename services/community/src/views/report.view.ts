import type { Report } from '../models/report.model';

// What the client sees (AM report dtoOut). assetName is the copy stored with the report (kept after the asset is
// deleted).
export interface ReportView {
  id: string;
  // Null when the asset was deleted and this resolved report was kept as history; assetName still has its name.
  assetId: string | null;
  assetName: string;
  assetOwnerId: string | null;
  authorId: string;
  reason: string;
  status: string;
  createdAt: string;
  decidedById: string | null;
  decidedAt: string | null;
}

// report/list and report/get add the user names from identity (null when the user no longer exists or identity did
// not answer). AM report/get step 3 asks for them; in report/list they are an addition to the AM dtoOut, the admin
// report table shows them. The other answers (create, accept, deny) have no names, as in the AM.
export interface NamedReportView extends ReportView {
  assetOwnerName: string | null;
  authorName: string | null;
}

export type ReportNames = {
  users: ReadonlyMap<string, string>;
};

function userName(names: ReportNames, id: string | null): string | null {
  return (id && names.users.get(id)) ?? null;
}

export function toReportView(report: Report): ReportView {
  return {
    id: report.id,
    assetId: report.assetId,
    assetName: report.assetName,
    assetOwnerId: report.assetOwnerId,
    authorId: report.authorId,
    reason: report.reason,
    status: report.status,
    createdAt: report.createdAt.toISOString(),
    decidedAt: report.decidedAt?.toISOString() ?? null,
    decidedById: report.decidedById,
  };
}

export function toNamedReportView(report: Report, names: ReportNames): NamedReportView {
  return {
    ...toReportView(report),
    assetOwnerName: userName(names, report.assetOwnerId),
    authorName: userName(names, report.authorId),
  };
}
