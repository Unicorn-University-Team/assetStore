# Spec: ověření e-mailu při registraci a přihlášení přes Google

**Sprint:** S3 · **Autor:** Yuriy Zharlikov · **Datum:** 16. 12. 2026 · **Služby:** identity, mailer, frontend

## 1. Cíl

1. Po registraci heslem uživatel potvrdí svůj e-mail odkazem s jednorázovým tokenem.
2. Uživatel se může zaregistrovat i přihlásit účtem Google.

Zůstává stávající přihlášení: vlastní účty v `identity`, JWT (RS256) a session s refresh tokenem v cookies.
Firebase se nepoužívá, aby nevznikl druhý systém účtů.

## 2. Datový model (identity)

| Změna | Význam |
| --- | --- |
| `user_account.email_verified_at` (nullable) | kdy uživatel prokázal, že mu e-mail patří; prázdné = nikdy |
| `user_account.email_verification_required` (default `false`) | `true` = bez potvrzení se nepřihlásí |
| `user_account.password_hash` → nullable | účet založený přes Google nemá heslo |
| `user_account.google_sub` (nullable, unique) | identifikátor účtu Google (`sub`) |
| tabulka `email_token` | `token_hash` (SHA-256, unique), `user_id`, `created_at`, `expires_at` |

Stávající účty mají `email_verification_required = false`, takže se jim nic nemění.

## 3. Ověření e-mailu

### Zapnutí
Ověření je zapnuté, když má identity `MAILER_URL` i `MAILER_API_KEY`. Bez maileru by e-mail nepřišel, proto se
pak registrace chová jako dnes.

### Endpointy

| Endpoint | Vstup | Výstup |
| --- | --- | --- |
| `POST /api/auth/register` (auth/register) | `username, email, password` | 201 `{ id, username, email, verificationRequired }` |
| `POST /api/auth/verify-email` (auth/verifyEmail) | `token` | 200; 400 = neplatný, použitý nebo prošlý token |
| `POST /api/auth/resend-verification` (auth/resendVerification) | `email` | vždy 202 (neprozrazuje, zda účet existuje) |
| `POST /api/auth/login` | beze změny | navíc 403 `code: "emailNotVerified"`, jen po správném hesle |

### Pravidla
- Token: 32 náhodných bajtů, platí 24 hodin, jde použít jednou; v databázi je jen hash.
- Nový token zruší předchozí. Znovu poslat jde nejdřív po 60 s.
- Odkaz `/verify-email#token=…`: token je za `#`, takže se neposílá serveru v URL. Potvrzuje se tlačítkem
  (POST), aby token nespotřeboval skener pošty.
- Uvítací e-mail se posílá až po potvrzení.

### Mailer
Nová událost `emailVerification` `{ verification: { id, token }, recipients: [uživatel] }`. Klíč
`emailVerification:<id>`, takže každé nové odeslání je nová zpráva. Mailer musí být nasazen **dřív** než identity
(repozitář `assetStore-mailer`), jinak událost odmítne (400).

## 4. Přihlášení přes Google

Tlačítko Google Identity Services na stránkách Log in a Create account vrátí ID token. Frontend ho pošle na
`POST /api/auth/google` `{ credential }` (auth/loginWithGoogle).

1. identity ověří podpis (JWKS Google, knihovna `jose`), `iss`, `aud = GOOGLE_CLIENT_ID`, expiraci a
   `email_verified = true`. Jinak 401.
2. Účet se stejným `google_sub` → přihlášení.
3. Jinak účet se stejným e-mailem → propojení. Pokud e-mail nikdy nebyl ověřen, **zruší se heslo a všechny
   session** (někdo cizí mohl účet založit na tuto adresu).
4. Jinak nový účet: role USER, bez hesla, e-mail ověřený, username z jména v Google (unikátní, max 50 znaků).
5. Suspendovaný účet → 403. Úspěch = stejné cookies a session jako u přihlášení heslem.

`GET /api/auth/config` vrací `{ googleClientId }`. Prázdné = tlačítko se neukáže, endpoint odpoví 503.
Client ID není tajné; klient secret se nepoužívá.

## 5. Akceptační kritéria a testy

| ID | Kritérium |
| --- | --- |
| EV-01 | Registrace vytvoří neověřený účet a pošle jednu událost `emailVerification` |
| EV-02 | Neověřený účet se nepřihlásí (403), se špatným heslem dostane 401 |
| EV-03 | Platný token účet ověří; podruhé a po 24 h vrátí 400 |
| EV-04 | Resend vrací 202 i pro neznámý e-mail a neposílá častěji než jednou za 60 s |
| EV-05 | Bez maileru funguje registrace jako dříve |
| GA-01 | Nový uživatel Google dostane účet a session |
| GA-02 | Opakované přihlášení nevytvoří druhý účet |
| GA-03 | Token s cizím `aud`, prošlý nebo s neověřeným e-mailem → 401 |
| GA-04 | Propojení s neověřeným účtem zruší heslo a session |
| GA-05 | Suspendovaný účet → 403 |

## 6. Mimo rozsah
Reset hesla, odpojení účtu Google, mazání neověřených účtů (neověřený účet dál drží username a e-mail).

## 7. Nasazení
1. Mailer: zkopírovat `src/` a `test/` do `assetStore-mailer` a nasadit.
2. Google Cloud Console: OAuth Client ID typu Web, *Authorized JavaScript origins*: adresa webu a
   `http://localhost:5173`.
3. Server: nic, Client ID je výchozí hodnota v `docker-compose.yml` (jiné lze dát přes `GOOGLE_CLIENT_ID` v `.env`).
4. Merge do `main` (CI nasadí a spustí migrace).

## 8. Rozdělení práce

| Větev | Úkol | Odhad |
| --- | --- | --- |
| `feat/email-verification` | spec, mailer, BE, FE, testy | 5 h |
| `feat/google-auth` (navazuje na první) | BE, FE, testy | 5 h |

Po schválení je potřeba doplnit BM a AM (nové use cases a atributy `userAccount`).
