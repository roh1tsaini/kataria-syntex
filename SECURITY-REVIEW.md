# Security and free-tier review

What protects the app and website, what each control cannot do, and the risks Rohit has accepted. Based on the source and provider documents; live behavior is unproven until the checks in [backlog.md](apps/app/backlog.md#tidb-launch-work) are done. Rules: [spec.md](apps/app/spec.md). Dependencies: [SECURITY-DEPENDENCIES.md](SECURITY-DEPENDENCIES.md).

## People, sessions and access

- **Every route needs a live session** except the named public ones. A read joins the person, device and session and checks role and staff access ([access.ts](apps/app/src/server/auth/access.ts)). A business write locks all three and checks again inside its transaction ([permissions.ts](apps/app/src/server/auth/permissions.ts)). What the screen hides is never the control.
- **Sessions** are random 32-byte tokens, stored only as SHA-256. They last until sign-out, device removal, a block, a reset or a changed phone number or email. A browser cookie is HttpOnly, SameSite=Lax, Secure on HTTPS, and lasts 400 days from its last use. Android keeps the token under a Keystore key and allows no backup or phone-to-phone copy; Electron keeps it in the system keychain and never falls back to plain text when packaged.
- **Managing people** is one service for the app and Telegram ([users.ts](apps/app/src/server/auth/users.ts)): it checks the target under row locks and writes to Logs in the same transaction. The last active admin cannot be blocked or made staff. A role or access change applies at once. Nobody changes the developer's role or blocks that account. There is no public signup.
- **Setup** works only from the developer's private chat on an empty database, and one lock row settles two attempts at once ([developer-setup.ts](apps/app/src/server/auth/developer-setup.ts)).

## Sign-in

- **Codes** have 8 characters from a 31-character alphabet, drawn without bias and used once by compare-and-set. A requested code is hashed with the device's claim secret, lasts 5 minutes and allows 5 guesses. A created code (10 minutes) and the setup code (5 minutes) are stored as an HMAC under a server key, so a copy of the database cannot be guessed offline, and each survives 100 wrong guesses at most.
- **QR sign-in** only adds a person's own new device: a signed-in device approves with the last 4 characters. The claim needs its own secret and rechecks the approver, device, expiry and authorization version under locks.
- **Privacy:** known, unknown and blocked people get the same answer and the same database work, and messages go out after the response. Timing on the live system is unmeasured.
- **Limits** apply per address, device and person. Waiting for an approval is limited in memory behind a signed ticket, without touching the database. A device id is a label, never proof.
- **Turnstile** guards browser sign-in and the PC's QR start, checked for host and action. Android and Electron do not use it, and a script can imitate them: it then meets the limits above, never business data.
- **Requests from other sites:** a cookie request that changes something must carry the exact app origin ([csrf.ts](apps/app/src/server/lib/csrf.ts)). Bearer requests send no cookie.
- **A stranger who knows a phone number** can cause at most 5 messages in 15 minutes, then one alert. They can also use up a created code's guesses; another is then created. Codes are passed on only after calling the person on the saved number. The device name in a message is the requester's own claim, shown as plain short text.

## Telegram

- The webhook secret is checked before any database work. Actions run only from the developer's private chat or the one trusted group, from a person posting as themselves. Typed messages older than 5 minutes are ignored, and every change needs a single-use confirmation that lasts 5 minutes, with authority checked again when it is used. Values in messages are escaped.
- **The group is full control.** Anyone in it can add, block, reset and promote admins and staff and create their sign-in codes, but never touch the developer. The bot does not check membership, so keep the group private, let only the developer add people and keep no invite link.
- **One factor:** whoever holds the developer's Telegram account can sign in as the developer. Losing it blocks Telegram control. There is no authenticator app and no recovery code, by choice.
- A failed message never undoes a sign-in or a change, and is never retried or sent elsewhere. Email and SMS are not connected.

## Business data

- Bodies are limited in real bytes, depth and time before parsing ([bounded-json.ts](apps/app/src/server/lib/bounded-json.ts)), then checked with Zod. Queries are parameterized. Answers are `no-store`, and no stack trace reaches a client.
- Saves carry an operation reference, so a repeated save returns the first result instead of a second record. A save whose answer was lost across an app restart is not yet recovered ([backlog.md](apps/app/backlog.md#remaining-security-and-reliability-gaps)).
- Lists load in bounded batches inside the person's access.
- **Error reports** ([diagnostics.ts](apps/app/src/server/lib/diagnostics.ts)) use a separate D1: build, area, code, reference and source line only, never form data, names, codes or tokens. At most 1,000 saves a day, 10,000 rows and 30 days. A failed report never affects a save. Grouped alerts go to Telegram; if Cloudflare itself is down, no alert is sent.

## AI connections

- Off by default. AI apps use their own addresses and tokens: theirs open nothing under `/api`, and a person's session does not open `/mcp`. The switch and the connection are checked again inside every write.
- OAuth code sign-in with S256 proof and exact return addresses. Access lasts an hour, the refresh token changes at every use, and an old one used after 5 minutes ends the connection. Registering an app stores nothing: its id is its details signed by the server ([clients.ts](apps/app/src/server/ai/clients.ts)).
- **Accepted:** whoever holds an unused code gets full control of Masters. An AI app can be misled by text it reads, and the server cannot see whether a person agreed. Deletes come back from the Recycle bin, an overwritten value only from Logs while it is kept. There is no hourly limit on deletes, by Rohit's decision; calls are limited to 240 a minute for each connection in one server instance.

## Desktop and Android

- **Electron** runs sandboxed with context isolation and no Node in the page. Only the app window's top frame on the app's own address may use the bridge, and the window gets no browser permission except writing to the clipboard. Links open in the normal browser over the web only.
- The bridge forwards only `/api/` calls to the app's own server, adds the token itself, drops a token, cookie or origin the page supplies and follows no redirect. No message returns the token to the page ([api-bridge.ts](apps/app/electron/api-bridge.ts), [preload-surface.test.ts](apps/app/electron/preload-surface.test.ts)).
- PDFs cross the bridge as bytes with a PDF header, up to 20 MB, never as a path. The print window sees only its own file and never the network.
- **WhatsApp** runs the official site in its own session for each account. Camera and microphone are given only right after a click, on the visible account. The still picture behind a dialog stays in memory.
- **Android updates** are checked for address, size, hash and that the APK is this same app; Android then demands the same signing key. Web bundles are signed, and native code verifies them with a key built into the APK.
- **Accepted for now:** desktop installers carry no signature of our own. Whoever could replace files on R2 could replace an installer and its hash together. macOS and Windows builds are unsigned, because certificates cost money. Plan: [Free signed-update design](apps/app/backlog.md#free-signed-update-design).
- The app's code is public to anyone who downloads it. Nothing secret is in it, and no source maps are published.

## Printing on another PC

- **The line** ([print.ts](apps/app/src/server/routes/print.ts)) opens only for the desktop app's own signed-in session, checked like every route. It needs the bearer token and refuses any request that names an origin, so no web page can open one.
- **Access ends at once.** Sign-out, a removed device, a block, a reset and every change to a person close the lines they touch, and the PC must pass the check again. If that call fails, the line can still give nothing away: it carries record ids only, and the PC reads every record with its own session.
- **A job** goes out only after the server has checked that the sender may see that record. It holds ids and print options, never a name, an address, a file or a path. The PC prints only to a printer of its own list, and only what it can do.
- **Limits:** messages up to 64 KB and 120 a minute for each line, each checked against a schema; anything else closes the line. 20 jobs a minute for each person, 30 open ones for each PC, 50 PCs. Nothing about jobs is logged.
- **On the PC** the abilities of printers come from Windows PowerShell with one fixed text, without any word from outside. No printer setting is changed.
- **Accepted:** everyone who may see a challan sees the names of the PCs online and of their printers, and can use their paper.

## Hosting and the free allowances

- **One shared daily request allowance.** Files are served without counting, but every request that reaches a Worker counts, refused ones too. A deliberate flood can therefore use up the day for staff, and no application code prevents that. Blocking before the Worker needs an own domain, which is outside the $0 rule. Cloudflare Access is excluded at Rohit's request.
- **A separate API address, CORS or a platform header is not a control.** The app stays on one origin; only sessions and permissions decide.
- **Release files** are public. Any key in the bucket can be asked for, so nothing private may ever be stored there. R2 downloads cost nothing, but storage and operations beyond the free allowance are billed.
- **Website inquiries:** limited body, hidden trap field, Turnstile, then one atomic database statement ([inquiry.ts](apps/web/src/server/inquiry.ts)). The pages themselves are static files.
- **Keys:** the deploy uses one Cloudflare token for everything and one database login for both migrations and the running app. Splitting them would limit a leak. Secrets reach no pull request job, log or file. Actions are pinned by commit, and no checkout leaves a GitHub credential on disk. Account two-factor sign-in and the token's real rights have not been checked.
- **One provider, no spare host,** by Rohit's choice: a Cloudflare or TiDB outage stops the app until it ends. TiDB's own snapshots are the only backup ([DEPLOY.md](DEPLOY.md#backups)).

### S16 - Budget verification gap: bound R2 storage and operations within the free allowance

- Unproven: real storage and operation use of the R2 account, and room for the next release while the old one is still stored. Cloudflare's budget alerts only tell, they do not stop spending.
- Planned: refuse a publication that would pass the free allowance, and answer known release names only.
- A download reads the bucket once, a partial one twice. Even with the whole daily request allowance spent on downloads, that stays under the free monthly reads ([R2 allowances](https://developers.cloudflare.com/r2/pricing/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/)).

## Checks and remaining evidence

Not proven by reading the code, and tracked in [backlog.md](apps/app/backlog.md#tidb-launch-work):

- Locking, parallel claims and rate limits on the live database, its use of the free allowance, and a restore.
- Worker processing time, asset routing, headers, Turnstile and Telegram on the live addresses.
- Real use and storage growth over the years.
- Phones and PCs in use: camera, scanning, keyboard, printing, installing and updating.
