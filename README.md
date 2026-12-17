# DevDEL Roblox news Discord bot

A private, owner-only dashboard for curating Roblox news and publishing reviewed announcements to Discord.

## Requirements

- Node.js 18 or newer
- A Discord application with an OAuth2 client ID and client secret
- The Discord user ID for the owner (`vyazxs`)

## Configure Discord OAuth

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create or select the DevDEL application.
2. Under **OAuth2 → General**, add the exact redirect URI `http://localhost:3000/auth/callback` for local development. For deployment, use `https://your-domain/auth/callback`.
3. Copy `.env.example` to `.env` and add your Discord application values. `DISCORD_OWNER_ID` must be the owner's numeric Discord user ID; usernames are not used for access control.

```env
PORT=3000
DISCORD_CLIENT_ID=your-application-client-id
DISCORD_CLIENT_SECRET=your-application-client-secret
DISCORD_OWNER_ID=your-numeric-discord-user-id
PUBLIC_ORIGIN=http://localhost:3000
```

The server reads `.env` automatically; environment variables already set by your host take precedence. Keep `.env` and the client secret private. On a public deployment, use HTTPS and set `PUBLIC_ORIGIN` to the HTTPS origin. `.env` is ignored by Git; only the placeholder `.env.example` is published.

## Run

```sh
npm start
```

Open `http://localhost:3000`. Only the configured owner can sign in and access the dashboard. Use **Roblox News** to open official sources, then compose and review posts in **Studio**. Studio supports an optional HTTPS source link, which makes the embed title link to the original story; add a title when using a source link. In **Setup**, connect as many Discord webhook destinations as you need. Studio asks for confirmation before sending to every connected webhook; remove individual destinations or disable them all in Setup. Sending is limited to one broadcast every 60 seconds.

The News tab links to official Roblox sources; it does not automatically scrape or repost articles. The Activity tab stores delivery counts and timestamps in that browser only, never the message text.

Webhook URLs are stored in the local `.devdel-webhooks.json` file with owner-only file permissions, are never returned to the browser, and survive server restarts. Keep the server directory private and do not share or commit this file. Discord OAuth sessions are held in memory and expire when the server restarts. Configure the dashboard for a single trusted owner; this small server does not include a database or multi-user administration.

## Deploy to Render

1. Push this repository to GitHub and create a new **Blueprint** in Render from the repository. Render will read [render.yaml](./render.yaml).
2. Provide `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and `DISCORD_OWNER_ID` when Render prompts for them. These values are secret environment variables and are not stored in the repository.
3. After the service is created, copy its public URL from Render. In the Discord Developer Portal, add `<your-render-url>/auth/callback` as an OAuth2 redirect URI.
4. Open the Render service URL and sign in as the configured owner.

The Blueprint uses a paid Starter web service and a 1 GB persistent disk so webhook settings survive deploys and restarts. The app uses Render's generated public URL automatically; no `PUBLIC_ORIGIN` value is needed there. Local deployments can continue to use `.env`.
