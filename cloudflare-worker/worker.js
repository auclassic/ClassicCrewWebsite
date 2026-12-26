const DISCORD_API = "https://discord.com/api/v10";
const CACHE_SECONDS = 300;
const MESSAGE_LIMIT = 30;

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Cache-Control": "public, max-age=30",
      "Content-Type": "application/json; charset=utf-8",
      "Vary": "Origin"
    }
  });
}

function allowedOrigin(request, env) {
  const requestOrigin = request.headers.get("Origin");
  const configured = env.ALLOWED_ORIGIN || "https://amongusclassic.xyz";
  const isLocalOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(
    requestOrigin || ""
  );
  return requestOrigin === configured || isLocalOrigin ? requestOrigin : configured;
}

async function discordRequest(env, path) {
  if (!env.DISCORD_BOT_TOKEN) {
    throw new Error("DISCORD_BOT_TOKEN is not configured");
  }

  const response = await fetch(`${DISCORD_API}${path}`, {
    headers: {
      Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "User-Agent": "ClassicCrewNews/1.0"
    }
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Discord API returned ${response.status}: ${details}`);
  }

  return response.json();
}

function authorAvatar(author) {
  if (author.avatar) {
    return `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=96`;
  }
  const index = Number((BigInt(author.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function normalizeMessage(message, channel) {
  const imageAttachments = message.attachments
    .filter(attachment => /^image\//.test(attachment.content_type || ""))
    .map(attachment => ({
      id: attachment.id,
      filename: attachment.filename,
      url: attachment.proxy_url || attachment.url
    }));

  return {
    id: message.id,
    channelId: channel.id,
    channelName: channel.name,
    author: {
      name: message.author.global_name || message.author.username,
      username: message.author.username,
      avatar: authorAvatar(message.author),
      bot: Boolean(message.author.bot)
    },
    content: message.content || "",
    createdAt: message.timestamp,
    editedAt: message.edited_timestamp,
    images: imageAttachments,
    embeds: message.embeds
      .filter(embed => embed.title || embed.description || embed.url || embed.thumbnail)
      .map(embed => ({
        title: embed.title || "",
        description: embed.description || "",
        url: /^https?:\/\//i.test(embed.url || "") ? embed.url : "",
        image: /^https?:\/\//i.test(embed.thumbnail?.url || "")
          ? embed.thumbnail.url
          : ""
      })),
    url: `https://discord.com/channels/${channel.guild_id}/${channel.id}/${message.id}`
  };
}

async function buildFeed(env) {
  const channelIds = (env.NEWS_CHANNELS || "")
    .split(",")
    .map(id => id.trim())
    .filter(id => /^\d{17,20}$/.test(id));

  if (channelIds.length === 0) {
    throw new Error("NEWS_CHANNELS is not configured");
  }

  const channels = await Promise.all(channelIds.map(async id => {
    const channel = await discordRequest(env, `/channels/${id}`);
    const messages = await discordRequest(
      env,
      `/channels/${id}/messages?limit=${MESSAGE_LIMIT}`
    );
    return messages
      .filter(message => !message.pinned || message.content || message.attachments.length)
      .map(message => normalizeMessage(message, channel));
  }));

  const items = channels
    .flat()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MESSAGE_LIMIT);

  return {
    generatedAt: new Date().toISOString(),
    items
  };
}

export default {
  async fetch(request, env, ctx) {
    const origin = allowedOrigin(request, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Vary": "Origin"
        }
      });
    }

    if (request.method !== "GET" || (url.pathname !== "/" && url.pathname !== "/news")) {
      return jsonResponse({ error: "Not found" }, 404, origin);
    }

    const requestOrigin = request.headers.get("Origin");
    const isLocalOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(
      requestOrigin || ""
    );
    if (requestOrigin && requestOrigin !== origin && !isLocalOrigin) {
      return jsonResponse({ error: "Origin is not allowed" }, 403, origin);
    }

    const cache = caches.default;
    const cacheKey = new Request(
      `${url.origin}/news-feed?origin=${encodeURIComponent(origin)}`
    );
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    try {
      const feed = await buildFeed(env);
      const response = jsonResponse(feed, 200, origin);
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return new Response(response.body, {
        status: response.status,
        headers: {
          ...Object.fromEntries(response.headers),
          "Cache-Control": `public, max-age=${CACHE_SECONDS}`
        }
      });
    } catch (error) {
      console.error("Unable to load Discord news", error);
      const match = String(error?.message || "").match(/Discord API returned (\d{3})/);
      const reason = {
        401: "Discord bot authentication failed",
        403: "Discord bot cannot access one of the news channels",
        404: "One of the configured Discord channels was not found",
        429: "Discord rate limit reached; try again shortly",
        500: "Discord is temporarily unavailable",
        502: "Discord is temporarily unavailable",
        503: "Discord is temporarily unavailable"
      }[match?.[1]] || (match ? `Discord returned status ${match[1]}` : "");
      return jsonResponse(
        { error: reason || "Discord news is temporarily unavailable" },
        502,
        origin
      );
    }
  }
};

