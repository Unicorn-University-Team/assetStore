// Hands one event to the mailer (separate service on the VPS, repo assetStore-mailer): POST {url}/v1/events.
// Callers do not await it and it never throws: an e-mail must not fail or slow down the request itself. Tries again
// when building the body or the mailer fails; a 4xx is final (our request or key is wrong). The mailer ignores a
// repeated event. Empty url or apiKey = e-mails off.

// How long to wait before each try: right away, then after 2 s and 10 s (tests make them shorter).
export const mailerTries = { delaysMs: [0, 2_000, 10_000] };

export interface MailerEventOptions {
  url: string;
  apiKey: string;
  // What is sent, for the error log, e.g. "reportCreated of report <id>". No e-mail addresses.
  label: string;
  // Built on every try, so a body that needs another service (addresses from identity) can be retried too.
  body: () => unknown;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function sendMailerEvent({ url, apiKey, label, body }: MailerEventOptions): Promise<void> {
  if (!url || !apiKey) return;
  let lastError: unknown;
  for (const delay of mailerTries.delaysMs) {
    if (delay) await sleep(delay);
    try {
      const response = await fetch(`${url.replace(/\/+$/, '')}/v1/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(await body()),
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) return;
      lastError = new Error(`mailer answered ${response.status}: ${await response.text()}`);
      if (response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
  }
  console.error(`Could not hand ${label} to the mailer:`, lastError);
}
