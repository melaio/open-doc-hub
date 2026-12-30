# Security policy

Report a vulnerability privately, never in a public issue or pull request.

## Report a vulnerability

On this repository's GitHub page, open **Security**, then **Report a vulnerability**. Include:

- the version or commit, and how the hub is deployed (Docker, compose or from source);
- the steps or a request that reproduces it;
- what an attacker gains, and which role they need (anonymous, viewer, editor, owner or admin).

Remove real tokens, passwords and `HUB_SECRET_KEY` from logs and screenshots.

## Supported versions

Fixes go to the latest release. Upgrade to it before you report, if you can.

## Running a hub safely

- Keep `HUB_SECRET_KEY` out of git and back it up apart from the data. It encrypts every stored secret.
- Set `HUB_DB_PASSWORD`. The compose file's default is `hub`.
- Serve the hub over HTTPS, behind a reverse proxy.
- Keep `HUB_RUN_ALLOW` as narrow as possible. It lists the private addresses that notebook runs may reach.
- Leave `HUB_PUBLIC_DOCS` off unless you publish docs to anonymous readers.

The [README](README.md#configuration) describes every setting.
