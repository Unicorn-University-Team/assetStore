import { HttpError } from '@assetstore/shared';

// What community tells us about a report (POST /internal/events). Only the data the e-mails need.
export const EVENT_TYPES = ['reportCreated', 'reportResolved', 'reportRejected'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface ReportInfo {
  id: string;
  assetId: string | null;
  assetName: string;
  reason: string;
  authorId: string;
  assetOwnerId: string;
}

export interface ReportEvent {
  type: EventType;
  report: ReportInfo;
  // reportResolved only: the owner's account after the violation was added (identity user/addViolation).
  assetOwner?: { status: string; confirmedViolations: number };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(400, `"${field}" must be a uuid`);
  return value.toLowerCase();
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new HttpError(400, `"${field}" must be a text of 1 to ${max} characters`);
  }
  return value;
}

// Checks the body of POST /internal/events and keeps only the known fields.
export function readEvent(body: unknown): ReportEvent {
  const raw = (body ?? {}) as Record<string, unknown>;
  const type = EVENT_TYPES.find((item) => item === raw.type);
  if (!type) throw new HttpError(400, `"type" must be one of: ${EVENT_TYPES.join(', ')}`);

  const report = (raw.report ?? {}) as Record<string, unknown>;
  const event: ReportEvent = {
    type,
    report: {
      id: uuid(report.id, 'report.id'),
      assetId: report.assetId === null || report.assetId === undefined ? null : uuid(report.assetId, 'report.assetId'),
      assetName: text(report.assetName, 'report.assetName', 100),
      reason: text(report.reason, 'report.reason', 40),
      authorId: uuid(report.authorId, 'report.authorId'),
      assetOwnerId: uuid(report.assetOwnerId, 'report.assetOwnerId'),
    },
  };

  if (type === 'reportResolved') {
    const owner = (raw.assetOwner ?? {}) as Record<string, unknown>;
    const confirmedViolations = owner.confirmedViolations;
    if (typeof confirmedViolations !== 'number' || !Number.isSafeInteger(confirmedViolations) || confirmedViolations < 0) {
      throw new HttpError(400, '"assetOwner.confirmedViolations" must be a whole number');
    }
    event.assetOwner = { status: text(owner.status, 'assetOwner.status', 20), confirmedViolations };
  }
  return event;
}

// A retry of the same event (same report, same type) is stored only once.
export function eventKey(event: ReportEvent): string {
  return `${event.type}:${event.report.id}`;
}
