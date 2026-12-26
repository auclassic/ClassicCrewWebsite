# Classic Crew Discord news worker

This Worker reads the two configured public Discord channels and returns a sanitized feed for `news.html`. The Discord bot token stays in Cloudflare and is never included in the website.

## One-time setup

1. Create a Discord application and bot in the Discord Developer Portal.
2. Enable **Message Content Intent** for the bot.
3. Invite the bot to the server with:
   - View Channels
   - Read Message History
4. Confirm that the bot can view both configured channels.
5. Run from `cloudflare-worker`:
   - `npx wrangler login`
   - `npx wrangler secret put DISCORD_BOT_TOKEN`
   - `npx wrangler deploy`
6. Copy the deployed Worker URL.
7. Replace `https://REPLACE-WITH-YOUR-WORKER.workers.dev/news` in `news.html` with the deployed URL plus `/news`.
8. Publish the website files.

The Worker caches results for five minutes. Changes to the channel list belong in `NEWS_CHANNELS` in `wrangler.toml`; do not place the bot token there.
