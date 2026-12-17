# DevDEL Discord dashboard

A private, owner-only dashboard for connecting Discord channel webhooks and sending reviewed announcement embeds.

## Requirements

- Node.js 18 or newer
- A Discord application with an OAuth2 client ID and client secret
- The Discord user ID for the owner (`vyazxs`)

## Configure Discord OAuth

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create or select the DevDEL application.
2. Under **OAuth2 → General**, add the exact redirect URI `http://localhost:3000/auth/callback` for local development. For deployment, use `https://your-domain/auth/callback`.
3. Set the environment variables below. `DISCORD_OWNER_ID` must be the owner's numeric Discord user ID; usernames are not used for access control.

```sh
export DISCORD_CLIENT_ID="your-application-client-id"
export DISCORD_CLIENT_SECRET="your-application-client-secret"
export DISCORD_OWNER_ID="your-numeric-discord-user-id"
export PUBLIC_ORIGIN="http://localhost:3000"
```

Keep the client secret private. On a public deployment, use HTTPS and set `PUBLIC_ORIGIN` to the HTTPS origin.

## Run

```sh
node server.js
```

Open `http://localhost:3000`. Sign in with the configured owner account, open **Setup**, and add a Discord webhook URL copied from the target channel's integrations. Up to five webhooks can be configured. Sending requires a deliberate confirmation, and broadcasts are limited to one every 60 seconds.

Webhook URLs are stored in the local `.devdel-webhooks.json` file with owner-only file permissions, are never returned to the browser, and survive server restarts. Keep the server directory private and do not share or commit this file. Discord OAuth sessions are held in memory and expire when the server restarts. Configure the dashboard for a single trusted owner; this small server does not include a database or multi-user administration.
