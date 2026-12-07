import type { Request, Response } from 'express';
import { readEvent } from '../events';
import { EventModel } from '../models/email.model';

export const EventController = {
  // POST /internal/events { type, report, assetOwner? } (community, after a report changed)
  // -> 202 { queued }. queued false = the same event was already stored. The e-mails are made and sent later
  // by the worker, so community never waits for identity or the mail server.
  async create(req: Request, res: Response) {
    const event = readEvent(req.body);
    const queued = await EventModel.add(event);
    res.status(202).json({ queued });
  },
};
