# Browser and phone checklist

Things the automated tests cannot show: a real browser, a real phone, a real passkey.
Tick each line, and write what you saw next to any that fails. Nothing here replaces the
unit and integration suites; it covers what only a person can see.

Record the date, the device and the browser at the top of each run.

| Run | Date | Device and browser | Address tested | Tester |
| --- | --- | --- | --- | --- |
| 1 |  |  |  |  |

## A. How to get a phone-capable test address

Passkeys and secure cookies need HTTPS, so a phone cannot use `http://<laptop-ip>:5173`.
Use the production image behind a temporary tunnel (no real data, throwaway database):

1. Start a quick tunnel to the port the stack will use:
   `cloudflared tunnel --url http://localhost:4871`. It prints `https://<random>.trycloudflare.com`.
2. Write a throwaway env file with that address:
   `node scripts/init-env.mjs --url <that address> --out <path>/env.phone`, then set `APP_PORT=4871`.
3. Start the stack under its own project name and image tag, so nothing else is touched:
   `IMAGE_TAG=phone-test docker compose -p itphone --env-file <path>/env.phone -f docker-compose.prod.yml up -d --build`
4. Create the first admin (prints a one-time link, 72 hours):
   `docker compose -p itphone --env-file <path>/env.phone -f docker-compose.prod.yml run --rm migrate node dist/src/commands/create-admin.js --email you@example.test --name "Tester"`
5. Open the link on the device you are testing.
6. When finished, stop the tunnel and remove the stack, its volumes and its image tag:
   `docker compose -p itphone --env-file <path>/env.phone -f docker-compose.prod.yml down -v`
   then `docker rmi issue-tracker:phone-test`.

The tunnel address is public while it runs and changes every run. Do not put real data in the
test stack, and do not leave it running. The demo seed (known passwords, known two-factor
secrets) must never be exposed through a tunnel; use `create-admin`, as above.

## B. Sign-in and two-factor (desktop browser, then phone)

- [ ] The one-time link opens the "set your password" screen; the password rules are shown.
- [ ] After setting the password you are not signed in yet; you must sign in with it.
- [ ] Before a second factor exists, every page except the enrolment screen is blocked.
- [ ] Authenticator app: the QR code scans; on a phone the "open in authenticator app" link opens the app.
- [ ] A wrong six-digit code is refused; the right one enrols and shows recovery codes once.
- [ ] Recovery codes can be copied or printed, and are not shown again.
- [ ] Passkey: "Add a passkey" asks for fingerprint, face or screen lock and succeeds.
- [ ] Sign out, then sign in with password plus the passkey; and again with password plus a code.
- [ ] A passkey alone (no password) never signs you in.
- [ ] Removing your last second factor is refused (admin or developer).
- [ ] Adding or removing a passkey asks for the password again.

## C. Screens added since v1.9 (desktop, then phone width)

- [ ] Notification bell: an "Account" notice appears when another admin recovers an account; unread count and "mark read" work.
- [ ] Settings → Backups: shows "never" with a warning on a fresh stack, and the last backup after one has run.
- [ ] Incident form: a service incident cannot be saved without "users affected" (0 is accepted).
- [ ] Incident class change that removes the 72-hour duty: the reason box appears, and saving is refused without it.
- [ ] A participant who is no longer an admin or developer cannot open a restricted incident (404 page).
- [ ] Issue board: columns scroll and load more; moving a card needs a close reason when closing.
- [ ] File viewer: images, PDF and text log open; next and previous step through files on a comment too.
- [ ] Issue list: sorting by every column; filter by one application; open a reporter's issues.
- [ ] Issue history: the module reporter is named; a close reason is shown.

## D. Reporting module on a phone (needs a registered app and the demo page)

- [ ] The module page loads over HTTPS with no mixed-content or CSP errors (browser console is clean).
- [ ] The language picker lists English plus every reviewed language, and only those.
- [ ] `?lang=<code>&preview=1` shows an unreviewed draft; without `preview=1` it stays English.
- [ ] Amharic and Tigrinya show Ethiopian dates only when their calendar names are reviewed.
- [ ] A network failure shows the translated message, not "Failed to fetch".
- [ ] The "not available" page appears for an unknown app key, in the right language.
- [ ] Filing an issue with a photo from the phone camera works; the file viewer can step through photos.

## E. Operations

- [ ] Run a backup through the migrate service and check the Backups panel shows it.
- [ ] Run `recover-account` for a throwaway user: the link works once, and the user must enrol again.
- [ ] Nightly 01:30 backup appears in the scheduler log after leaving the stack up overnight.

## Findings

| # | Where | What happened | Expected | Fixed? |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
