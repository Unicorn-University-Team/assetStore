import { app } from './app';
import { env } from './config/env';
import { createMailer } from './mailer';
import { startWorker } from './worker';

const mailer = createMailer();
app.listen(env.port, () => {
  console.log(`Notifier service is running on http://localhost:${env.port} (${env.nodeEnv}, mailer: ${mailer.kind})`);
});
startWorker(mailer);
