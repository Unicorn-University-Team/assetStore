import type { Request, Response } from 'express';
import { HttpError } from '@assetstore/shared';
import { CatalogClient } from '../clients/catalog.client';
import { IdentityClient } from '../clients/identity.client';
import { MailerClient } from '../clients/mailer.client';
import {
  REPORT_REASONS,
  REPORT_STATUSES,
  ReportModel,
  type Report,
  type ReportReason,
  type ReportStatus,
} from '../models/report.model';
import { toNamedReportView, toReportView, type ReportNames } from '../views/report.view';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function readReason(value: unknown): ReportReason {
  const reason = REPORT_REASONS.find((item) => item === value);
  if (!reason) throw new HttpError(400, `"reason" must be one of: ${REPORT_REASONS.join(', ')}`);
  return reason;
}

// report/list filter: open (default), resolved, rejected or all.
function readStatus(value: unknown): ReportStatus | null {
  if (value === undefined) return 'open';
  if (value === 'all') return null;
  const status = REPORT_STATUSES.find((item) => item === value);
  if (!status) throw new HttpError(400, `"status" must be one of: ${REPORT_STATUSES.join(', ')}, all`);
  return status;
}

// report/list filter: reports on the assets of this owner. Not given = everyone's assets (null).
function readAssetOwnerId(value: unknown): string | null {
  if (value === undefined) return null;
  // A repeated parameter arrives as an array, so only a single string is accepted.
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(400, '"assetOwnerId" must be a uuid');
  return value.toLowerCase();
}

// Whole number from the query string. max = null means no upper limit.
function readInteger(field: string, value: unknown, min: number, max: number | null, fallback: number): number {
  if (value === undefined) return fallback;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || (max !== null && number > max)) {
    const range = max === null ? `>= ${min}` : `from ${min} to ${max}`;
    throw new HttpError(400, `"${field}" must be an integer ${range}`);
  }
  return number;
}

// Invalid ids are reported as "not found" instead of reaching the database as a malformed uuid.
async function findReport(id: string): Promise<Report> {
  const report = UUID.test(id) ? await ReportModel.findById(id) : null;
  if (!report) throw new HttpError(404, 'Report not found');
  return report;
}

// User names from identity, one call for all the reports. The asset name is stored in the report itself.
async function namesFor(reports: Report[]): Promise<ReportNames> {
  const users = await IdentityClient.usernames(
    reports.flatMap((report) => [report.authorId, report.assetOwnerId]),
  );
  return { users };
}

export const ReportController = {
  // US-5, POST /api/assets/:assetId/reports: { reason, comment? }. Any logged-in user except the asset's owner.
  async create(req: Request<{ assetId: string }>, res: Response) {
    const authorId: string = res.locals.userId;
    const body = (req.body ?? {}) as { reason?: unknown };
    const reason = readReason(body.reason);

    const assetId = req.params.assetId.toLowerCase();
    const asset = UUID.test(assetId) ? (await CatalogClient.assetSummaries([assetId])).get(assetId) : undefined;
    if (!asset) throw new HttpError(404, 'Asset not found');
    if (asset.ownerId === null) {
    throw new HttpError(409, 'Cannot report an asset without an owner');
  }
    // AM report/create step 3, BM User account BR-03: a suspended user cannot report an asset.
    if ((await IdentityClient.status(authorId)) === 'SUSPENDED') {
      throw new HttpError(403, 'A suspended user cannot report an asset');
    }
    if (asset.ownerId === authorId) throw new HttpError(403, 'You cannot report your own asset');

    const report = await ReportModel.create({
      assetId,
      assetName: asset.name,
      assetOwnerId: asset.ownerId,
      authorId,
      reason,
    });
    void MailerClient.reportChanged('reportCreated', report);
    res.status(201).json(toReportView(report));
  },

  // GET /api/reports?status=&assetOwnerId=&pageIndex=&pageSize= (admin): newest first, open ones by default;
  // with assetOwnerId only the reports on that user's assets.
  async list(req: Request, res: Response) {
    const status = readStatus(req.query.status);
    const assetOwnerId = readAssetOwnerId(req.query.assetOwnerId);
    const pageIndex = readInteger('pageIndex', req.query.pageIndex, 0, null, 0);
    const pageSize = readInteger('pageSize', req.query.pageSize, 1, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE);
    const { items, total } = await ReportModel.findPage({ status, assetOwnerId, pageIndex, pageSize });
    const names = await namesFor(items);

    res.json({ itemList: items.map((report) => toNamedReportView(report, names)), pageInfo: { pageIndex, pageSize, total } });
  },

  // GET /api/reports/:id (admin)
  // AM report/get: also the names and status of the asset owner (identity, step 3) and whether the asset still exists
  // (catalog, step 4), so the page can offer the follow-up actions. Unlike the names, the status and assetExists
  // decide what the admin may do, so a failure of identity or catalog is an error (AM identityCallFailed /
  // catalogCallFailed, 503/502 from callService).
  async getById(req: Request<{ id: string }>, res: Response) {
    const report = await findReport(req.params.id);
    const [names, assetOwnerStatus, assetExists] = await Promise.all([
      namesFor([report]),
      report.assetOwnerId ? IdentityClient.status(report.assetOwnerId) : Promise.resolve(null),
      report.assetId ? CatalogClient.assetExists(report.assetId) : Promise.resolve(false),
    ]);
    res.json({ ...toNamedReportView(report, names), assetExists, assetOwnerStatus });
  },

  // US-6, AM report/accept, POST /api/reports/:id/accept (admin): open -> resolved and one confirmed violation of the
  // asset owner (identity; at the fifth the owner is suspended). Deleting the asset or the owner is a separate step.
  async accept(req: Request<{ id: string }>, res: Response) {
    const adminId: string = res.locals.userId;
    const report = await findReport(req.params.id);
    if (report.status !== 'open') throw new HttpError(409, `The report is already ${report.status}`);
    // The asset may have been deleted since the report was filed: then there is nothing left to judge.
    // A failure of catalog is an error (502/503), not "the asset is gone".
    if (!report.assetId || !(await CatalogClient.assetExists(report.assetId))) {
      throw new HttpError(409, 'The reported asset no longer exists, so the report cannot be accepted');
    }

    // AM step 4, then step 5; if step 5 fails, step 6 takes the violation back.
    const owner = await IdentityClient.addViolation(report.assetOwnerId, report.id);
    let accepted: Report | null;
    try {
      accepted = await ReportModel.accept(report.id, adminId);
    } catch (error) {
      // Another admin may have accepted the same report meanwhile: then the violation belongs to it and stays.
      const now = await ReportModel.findById(report.id);
      if (now?.status !== 'resolved') await IdentityClient.removeViolation(report.assetOwnerId, report.id);
      throw error;
    }
    if (!accepted) {
      // The report was deleted meanwhile (for example together with its asset): the violation must not stay.
      await IdentityClient.removeViolation(report.assetOwnerId, report.id);
      throw new HttpError(404, 'Report not found');
    }

    void MailerClient.reportChanged('reportResolved', accepted, owner);
    res.json({
      ...toReportView(accepted),
      assetOwnerStatus: owner.status,
      assetOwnerConfirmedViolations: owner.confirmedViolations,
    });
  },

  // US-7, POST /api/reports/:id/reject (admin): open -> rejected; a decided report is a 409.
  async reject(req: Request<{ id: string }>, res: Response) {
    const report = UUID.test(req.params.id) ? await ReportModel.reject(req.params.id, res.locals.userId) : null;
    if (!report) throw new HttpError(404, 'Report not found');
    void MailerClient.reportChanged('reportRejected', report);
    res.json(toReportView(report));
  },
};
