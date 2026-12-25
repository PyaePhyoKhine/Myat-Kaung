# Security Policy

## Supported versions

Only the latest release on the `main` branch is supported with security fixes. Older tags and forks are not supported unless noted in a release announcement.

| Version | Supported |
| --- | --- |
| Latest `main` | Yes |
| Older releases | No |

## Reporting a vulnerability

Please do **not** open a public issue for security vulnerabilities. Do not include real shop data, passwords, database backups, or personal information in any report.

Use GitHub Private Vulnerability Reporting if it is enabled on this repository:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the issue, the affected component (`server`, `web`, or deployment), steps to reproduce, and the impact you observed.

If Private Vulnerability Reporting is not available, open a public issue that says only "security report requested" with no technical details, and a maintainer will arrange a private channel. Never publish exploit details, credentials, or production URLs in a public issue.

Please include, when you can do so safely:

- Affected version or commit
- Component and endpoint (if applicable)
- Steps to reproduce against a local or disposable database
- Expected and actual behaviour
- Your assessment of impact

## Response and disclosure

- Reports are acknowledged as time permits; this is a community-maintained project and there is no guaranteed response time.
- A fix will be released under the same license ([AGPL-3.0-or-later](LICENSE)) so that downstream users can obtain the corresponding source code.
- Please allow reasonable time for a fix to be released before publicly disclosing details.
- Known, accepted upstream dependency risks are recorded in [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md). Please check that file before reporting a dependency advisory that is already documented there.

## Scope notes for self-hosters

- Run the API behind a reverse proxy (for example Caddy, see `deploy/Caddyfile`) and do not expose port `4000` directly to the public internet.
- Set a long, random `JWT_SECRET` (at least 32 characters). Registration and login fail without it. Never commit `server/.env` or real database URLs.
- Use a dedicated disposable database for tests (`TEST_DATABASE_URL` must name `myat_kaung_test`); never run tests against a production database.
- Keep PostgreSQL patched and back up with `pg_dump` before upgrades and restores. The in-app restore route is destructive to the selected database — test it only against a disposable database.
- Check `npm audit` for the root, `server`, and `web` packages before deploying, and review [docs/SECURITY-RISKS.md](docs/SECURITY-RISKS.md) for advisories that remain open by decision.
