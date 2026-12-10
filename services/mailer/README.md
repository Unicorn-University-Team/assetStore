# Mailer

Služba, která posílá e-maily Asset Storu: o reportech (US-5, US-6, US-7) a uvítání po registraci. Žije v tomto
monorepu v `services/mailer` (npm workspace `@assetstore/mailer`).

> **Kde se mailer nasazuje.** Na rozdíl od identity, catalogu a community **neběží na AWS v docker-compose**, ale
> zvlášť na VPS (k3s + ArgoCD) na adrese **https://notify-assetstore.fellor-horo.org**. Nasazení (Dockerfile,
> `deploy/k8s`, ArgoCD, CI s obrazem) zůstává v samostatném repozitáři
> [assetStore-mailer](https://github.com/Unicorn-University-Team/assetStore-mailer). Tady je jen **kód služby**.
> Viz [Vztah k repozitáři assetStore-mailer](#vztah-k-repozitáři-assetstore-mailer).

## Jak to celé funguje

```
Asset Store (AWS)                                    VPS, namespace assetstore-mail
identity  ─ po registraci ───────────────┐
community ─ zjistí adresy u identity ────┴─▶ POST /v1/events ─▶ mailer ─▶ Postgres (fronta) ─▶ SMTP (Amazon SES)
             Authorization: Bearer MAILER_API_KEY                  ▲                │
                                                                   └── worker každých 5 s ┘
```

1. **Služba zjistí, že se stalo něco, o čem má jít e-mail.** `community` při vytvoření, přijetí nebo zamítnutí
   reportu, `identity` po registraci.
2. **Pošle mailerovi událost i s příjemci.** Adresy zná jen identity; community si je vyžádá (`GET /internal/contacts`)
   a pošle je v události. Volání jde na pozadí přes `sendMailerEvent` (`packages/shared/src/mailer.ts`): report ani
   registrace na e-mail nikdy nečekají, při výpadku se to zkusí ještě za 2 s a 10 s, pak jen záznam do logu.
3. **Mailer událost a její e-maily uloží najednou** do své databáze (`src/models/email.model.ts`) a hned odpoví **202**.
   Stejná událost podruhé (typ + report, nebo `userRegistered` + uživatel) se neuloží, takže opakování nikdy nepošle
   e-mail dvakrát.
4. **Worker** (`src/worker.ts`) každých 5 s vezme e-maily, které jsou na řadě, a pošle je přes SMTP (nodemailer).

## API

`POST /v1/events`, hlavička `Authorization: Bearer <MAILER_API_KEY>`:

```json
{
  "type": "reportCreated | reportResolved | reportRejected",
  "report": { "id": "uuid", "assetId": "uuid | null", "assetName": "…", "reason": "copyright" },
  "assetOwner": { "status": "ACTIVE", "confirmedViolations": 2 },
  "recipients": [{ "userId": "uuid", "email": "…", "username": "…", "role": "author | owner | admin" }]
}
```

Po registraci (posílá identity):

```json
{
  "type": "userRegistered",
  "user": { "id": "uuid" },
  "recipients": [{ "userId": "uuid", "email": "…", "username": "…", "role": "user" }]
}
```

`assetOwner` jen u `reportResolved`. Odpověď **202** `{ "queued": true, "emails": 2 }`, duplicita
`{ "queued": false }`, špatný klíč **401**, špatné tělo **400**.

| Událost | Komu (podle `role`) |
|---|---|
| `reportCreated` | `author` (potvrzení), `admin` (nový report, odkaz na `/admin/reports/:id`) |
| `reportResolved` | `author` (přijato), `owner` (počet potvrzených porušení z 5, případně zablokování) |
| `reportRejected` | `author` (zamítnuto), `owner` (zamítnuto) |
| `userRegistered` | `user` (uvítání „Welcome on board!“ s odkazem na web) |

Ostatní role se u dané události ignorují; jeden uživatel dostane k události nejvýš jeden e-mail.

`GET /health` → `{ status, database, mailer }`; `mailer` je `smtp` (posílá) nebo `log` (prázdné `SMTP_URL`, e-maily se
jen vypíšou do logu).

## Fronta a opakování

- Nepovedené odeslání se zkusí znovu za 1 min, 5 min, 15 min, 1 h, 3 h a 6 h, potom stav `failed` + `last_error`.
- E-mail se před odesláním „zabere“, takže ani dva běžící pody ho nepošlou dvakrát. `SIGTERM` dokončí rozjeté kolo.
- Na rezervované adresy (`.test`, `.example`, `.invalid`, `.localhost`, `.local`, `example.com/.net/.org`) se nic
  nevytváří (`src/deliverable.ts`): demo účty by jen vracely bounce a ty kazí reputaci SES účtu.
- Každý e-mail končí prosbou označit ho jako „Not spam“; uživatelský text je v HTML escapovaný (`src/letters.ts`).

## Kde co leží

```
services/mailer/
├── prisma/schema.prisma        tabulky Event a Email (fronta)
├── prisma/migrations/          migrace
├── src/
│   ├── server.ts, app.ts       spuštění a Express aplikace (POST /v1/events, GET /health)
│   ├── events.ts, http.ts      validace události, ověření klíče
│   ├── models/email.model.ts   uložení události + e-mailů, výběr e-mailů na řadě
│   ├── worker.ts               smyčka odesílání a opakování
│   ├── mailer.ts               SMTP (nodemailer) nebo výpis do logu
│   ├── letters.ts              texty a HTML e-mailů
│   ├── deliverable.ts          rezervované adresy, na které se neposílá
│   └── config/env.ts           nastavení z proměnných prostředí
└── test/                       testy (Vitest); Prisma i SMTP jsou v nich nahrazené, databáze není potřeba
```

## Nastavení

Proměnné jsou v `.env.example`. Povinné jsou `DATABASE_URL` a `MAILER_API_KEY`.

| Proměnná | Význam |
|---|---|
| `PORT` | port, výchozí `3000` |
| `DATABASE_URL` | databáze fronty (vlastní Postgres maileru) |
| `MAILER_API_KEY` | tajný klíč, který Asset Store posílá jako `Authorization: Bearer …` (`openssl rand -hex 32`) |
| `SMTP_URL` | SMTP jako URL, např. `smtps://AKIA…:heslo@email-smtp.eu-central-1.amazonaws.com:465`; prázdné = jen log |
| `MAIL_FROM` | odesílatel, výchozí `Asset Store <support@fellor-horo.org>` |
| `SITE_URL` | web pro odkazy v e-mailech |
| `POLL_MS` | jak často worker hledá e-maily, výchozí `5000` ms |

Na straně identity a community jsou to `MAILER_URL` a `MAILER_API_KEY`; prázdné kterékoli = e-maily vypnuté, reporty i
registrace fungují stejně.

## Vývoj

```bash
cd services/mailer
cp .env.example .env
docker run -d --name mailer-db -p 5433:5432 -e POSTGRES_PASSWORD=dev postgres:17-alpine
npm run db:deploy && npm run dev        # http://localhost:3000
npm test                                # z kořene: npm test -w @assetstore/mailer
```

CI v tomto repozitáři mailer kontroluje stejně jako ostatní služby (schéma × migrace, typecheck, testy, build);
nenasazuje ho (viz níže).

## Vztah k repozitáři assetStore-mailer

Kód služby je teď v tomto monorepu, **nasazení zůstává v `assetStore-mailer`** (Dockerfile, `deploy/k8s`,
`deploy/argocd`, `create-secrets.sh`, CI, které staví obraz a zapisuje tag pro ArgoCD). Rozdělení na víc repozitářů
zůstává; monorepo je jen jedno místo, kde je vidět a testuje se všechno dohromady.

Dokud nasazení vychází z `assetStore-mailer`, změna kódu maileru se musí dostat i tam (zkopírovat `src/`, `prisma/`,
`test/` ze `services/mailer`). Až to bude potřeba, jde nasazení maileru přesunout sem a starý repozitář nechat jen
pro `deploy/`.
