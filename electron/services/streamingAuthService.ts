import { shell } from "electron";
import { createServer } from "http";
import { createHash, randomBytes } from "crypto";
import { AddressInfo } from "net";
import { StreamingAuthorizationPayload, StreamingAuthorizationResult, YouTubeBroadcastStatus } from "../../src/shared/types";
import {
  buildYouTubeBroadcastResource,
  buildYouTubeStreamResource,
  normalizeYouTubeBroadcastSettings,
  validateYouTubeBroadcastSettings
} from "../../src/shared/streamingPlatforms";
import {
  clearStoredProviderToken,
  getStoredProviderToken,
  resolveStreamingCredentials,
  setStoredProviderToken
} from "./streamingCredentialService";

const waitForCode = async (authorizeUrl: (redirectUri: string, state: string) => string) => {
  const state = randomBytes(24).toString("hex");
  return new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    let settled = false;
    const finish = (result: { code: string; redirectUri: string } | Error) => {
      if (settled) return;
      settled = true;
      try {
        server.close();
      } catch {
        // The listener may have failed before the server started.
      }
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const server = createServer((request, response) => {
      const url = new URL(request.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
      }
      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");
      const error = url.searchParams.get("error");
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end("<h2>OpenChurch authorization complete</h2><p>You may close this browser tab and return to the studio.</p>");
      if (error) finish(new Error(`Authorization was declined: ${error}`));
      else if (!code || returnedState !== state) finish(new Error("Authorization response could not be verified."));
      else finish({ code, redirectUri: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback` });
    });
    server.once("error", (error) => finish(error));
    server.listen(0, "127.0.0.1", async () => {
      const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
      try {
        await shell.openExternal(authorizeUrl(redirectUri, state));
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Unable to open the authorization page."));
      }
    });
    const timeout = setTimeout(() => {
      finish(new Error("Authorization timed out. Please try again."));
    }, 180_000);
    server.on("close", () => clearTimeout(timeout));
  });
};

type YouTubeApiError = {
  error?: {
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
  };
};

const youtubeScope = "https://www.googleapis.com/auth/youtube.force-ssl";
export const hasYouTubeWritePermission = (scope?: string) =>
  (scope ?? "").split(/\s+/).some((value) => value === youtubeScope || value === "https://www.googleapis.com/auth/youtube");

class YouTubePermissionError extends Error {}

const readYouTubeResponse = async <T>(response: Response, action: string): Promise<T> => {
  const body = await response.json().catch(() => ({})) as T & YouTubeApiError;
  if (response.ok) return body;
  const reasons = body.error?.errors?.map((error) => error.reason) ?? [];
  if (reasons.includes("liveStreamingNotEnabled")) {
    throw new Error("Enable live streaming for your channel in YouTube Studio, complete any verification or activation wait, then try Connect & Create again.");
  }
  if (reasons.includes("livePermissionBlocked") || reasons.includes("insufficientLivePermissions")) {
    throw new Error("YouTube has not allowed this channel to go live. Sign in with the channel owner and check live-streaming eligibility in YouTube Studio, then try again.");
  }
  if (reasons.includes("insufficientPermissions") || /insufficient permission/i.test(body.error?.message ?? "")) {
    const message = "YouTube permission is missing. Connect again, select the account that owns your channel, and allow the requested YouTube access on Google's consent screen.";
    if (action === "YouTube broadcast creation") throw new YouTubePermissionError(message);
    throw new Error(message);
  }
  const detail = body.error?.errors?.[0]?.message || body.error?.message;
  throw new Error(detail ? `${action}: ${detail}` : `${action} failed (${response.status}).`);
};

type GoogleTokenResponse = {
  scope?: string;
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
};

const requestYouTubeAccessToken = async (
  clientId: string,
  clientSecret: string | undefined,
  forceAccountSelection: boolean
) => {
  const stored = forceAccountSelection ? null : getStoredProviderToken("youtube");
  if (stored?.refreshToken && hasYouTubeWritePermission(stored.scopes)) {
    const refreshBody = new URLSearchParams({
      client_id: clientId,
      refresh_token: stored.refreshToken,
      grant_type: "refresh_token"
    });
    if (clientSecret) refreshBody.set("client_secret", clientSecret);
    const refreshResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: refreshBody
    });
    if (refreshResponse.ok) {
      const refreshed = await refreshResponse.json() as GoogleTokenResponse;
      const scopes = refreshed.scope ?? stored.scopes;
      if (hasYouTubeWritePermission(scopes)) {
        setStoredProviderToken("youtube", {
          ...stored,
          scopes,
          accessToken: refreshed.access_token,
          expiresAt: Date.now() + Math.max(60, refreshed.expires_in ?? 3600) * 1000
        });
        return refreshed.access_token;
      }
    }
    clearStoredProviderToken("youtube");
  }

  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const { code, redirectUri } = await waitForCode((callback, state) => {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      response_type: "code",
      scope: `openid email ${youtubeScope}`,
      access_type: "offline",
      prompt: "select_account consent",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state
    }).toString();
    return url.toString();
  });
  const tokenBody = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_verifier: codeVerifier
  });
  if (clientSecret) tokenBody.set("client_secret", clientSecret);
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody
  });
  const token = await readYouTubeResponse<GoogleTokenResponse>(tokenResponse, "YouTube token exchange");
  if (!hasYouTubeWritePermission(token.scope)) {
    clearStoredProviderToken("youtube");
    throw new Error("Google sign-in succeeded, but YouTube access was not granted. Click Connect & Create again and allow the YouTube permission on Google's consent screen.");
  }
  setStoredProviderToken("youtube", {
    scopes: token.scope,
    refreshToken: token.refresh_token,
    accessToken: token.access_token,
    expiresAt: Date.now() + Math.max(60, token.expires_in ?? 3600) * 1000
  });
  return token.access_token;
};

// Broadcast snippets identify the owning channel. A Google sign-in address
// can be a generated Brand Account alias and is never a channel display name.
const channelTitles = new Map<string, { title: string; expires: number }>();
const youtubeChannelTitle = async (headers: Record<string, string>, channelId?: string) => {
  const cached = channelId && channelTitles.get(channelId);
  if (cached && cached.expires > Date.now()) return cached.title;
  const query = channelId ? "id=" + encodeURIComponent(channelId) : "mine=true";
  const response = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&" + query, {
    headers, signal: AbortSignal.timeout(8000)
  });
  const channels = await readYouTubeResponse<{ items?: Array<{ id?: string; snippet?: { title?: string } }> }>(response, "YouTube channel lookup");
  const channel = channels.items?.[0];
  const title = channel?.snippet?.title?.trim();
  if (channel?.id && title) {
    if (channelTitles.size >= 64) channelTitles.clear();
    channelTitles.set(channel.id, { title, expires: Date.now() + 600_000 });
  }
  return title;
};

const authorizeYouTube = async (
  payload: StreamingAuthorizationPayload
): Promise<StreamingAuthorizationResult> => {
  const credentials = resolveStreamingCredentials("youtube");
  if (!credentials) {
    return { ok: false, message: "Open Controls → Settings → Streaming Accounts and enter the YouTube Desktop OAuth client ID. Add the client secret only if Google supplied one." };
  }
  const { clientId, clientSecret } = credentials;
  const broadcastSettings = normalizeYouTubeBroadcastSettings(payload.broadcast);
  const validationError = validateYouTubeBroadcastSettings(broadcastSettings);
  if (validationError) return { ok: false, message: validationError };

  const accessToken = await requestYouTubeAccessToken(clientId, clientSecret, payload.forceAccountSelection === true);
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json"
  };
  const account = await youtubeChannelTitle(headers) || "YouTube channel";
  const storedToken = getStoredProviderToken("youtube");
  if (storedToken) setStoredProviderToken("youtube", { ...storedToken, account });
  const currentValidationError = validateYouTubeBroadcastSettings(broadcastSettings);
  if (currentValidationError) throw new Error(currentValidationError);

  const broadcastResponse = await fetch(
    "https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails",
    {
      method: "POST",
      headers,
      body: JSON.stringify(buildYouTubeBroadcastResource(broadcastSettings))
    }
  );
  const broadcast = await readYouTubeResponse<{ id?: string }>(broadcastResponse, "YouTube broadcast creation");
  if (!broadcast.id) throw new Error("YouTube created the broadcast without returning its identifier.");

  const streamResponse = await fetch(
    "https://www.googleapis.com/youtube/v3/liveStreams?part=snippet,cdn,contentDetails",
    {
      method: "POST",
      headers,
      body: JSON.stringify(buildYouTubeStreamResource(
        broadcastSettings.title,
        payload.preset,
        payload.fps
      ))
    }
  );
  const stream = await readYouTubeResponse<{
    id?: string;
    cdn?: {
      ingestionInfo?: {
        ingestionAddress?: string;
        rtmpsIngestionAddress?: string;
        streamName?: string;
      };
    };
  }>(streamResponse, "YouTube stream endpoint creation");
  if (!stream.id) throw new Error("YouTube created the stream endpoint without returning its identifier.");

  const bindUrl = new URL("https://www.googleapis.com/youtube/v3/liveBroadcasts/bind");
  bindUrl.search = new URLSearchParams({
    id: broadcast.id,
    streamId: stream.id,
    part: "id,contentDetails"
  }).toString();
  const bindResponse = await fetch(bindUrl, { method: "POST", headers });
  await readYouTubeResponse(bindResponse, "YouTube broadcast binding");

  const ingestionInfo = stream.cdn?.ingestionInfo;
  const rtmpUrl = ingestionInfo?.rtmpsIngestionAddress || ingestionInfo?.ingestionAddress;
  const streamKey = ingestionInfo?.streamName;
  if (!rtmpUrl || !streamKey) throw new Error("YouTube did not return a usable RTMP endpoint.");
  return {
    ok: true,
    account,
    rtmpUrl,
    streamKey,
    broadcastId: broadcast.id,
    broadcastUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(broadcast.id)}`,
    message: "YouTube connected. The broadcast and reusable stream endpoint were created and bound with these settings."
  };
};

const validateBroadcastId = (id: string) => {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Error("Invalid YouTube broadcast identifier.");
};

export const openYouTubeBroadcast = async (id: string) => {
  validateBroadcastId(id);
  await shell.openExternal(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`);
};

export const getYouTubeSessionToken = async () => {
  const stored = getStoredProviderToken("youtube");
  let token = stored?.accessToken;
  if (!token || (stored?.expiresAt ?? 0) < Date.now() + 30000) {
    const credentials = resolveStreamingCredentials("youtube");
    if (!stored?.refreshToken || !credentials) throw Error("Reconnect your YouTube account to verify broadcast status. RTMP delivery alone does not confirm a live broadcast.");
    const body = new URLSearchParams({ client_id: credentials.clientId, refresh_token: stored.refreshToken, grant_type: "refresh_token" });
    if (credentials.clientSecret) body.set("client_secret", credentials.clientSecret);
    const refreshed = await readYouTubeResponse<GoogleTokenResponse>(await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(8000)
    }), "YouTube status sign-in");
    token = refreshed.access_token;
    setStoredProviderToken("youtube", { ...stored, accessToken: token, expiresAt: Date.now() + (refreshed.expires_in ?? 3600) * 1000 });
  }
  return token!;
};

// Read-only monitoring must never open an OAuth window or publish a broadcast.
export const getYouTubeBroadcastStatus = async (id: string): Promise<YouTubeBroadcastStatus> => {
  try {
    validateBroadcastId(id);
    const token = await getYouTubeSessionToken();
    const headers = { Authorization: `Bearer ${token}` };
    const broadcast = await readYouTubeResponse<{ items?: Array<{ snippet?: { liveChatId?: string; channelId?: string }; status?: { lifeCycleStatus?: string; privacyStatus?: string }; contentDetails?: { boundStreamId?: string; enableAutoStart?: boolean } }> }>(await fetch(
      `https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails&id=${encodeURIComponent(id)}`, { headers, signal: AbortSignal.timeout(8000) }
    ), "YouTube broadcast status");
    const item = broadcast.items?.[0];
    if (!item) throw Error("This broadcast is unavailable for the connected account. Check the channel and create a new broadcast if the previous one ended.");
    let streamStatus: string | undefined;
    if (item.contentDetails?.boundStreamId) {
      const streams = await readYouTubeResponse<{ items?: Array<{ status?: { streamStatus?: string } }> }>(await fetch(
        `https://www.googleapis.com/youtube/v3/liveStreams?part=status&id=${encodeURIComponent(item.contentDetails.boundStreamId)}`, { headers, signal: AbortSignal.timeout(8000) }
      ), "YouTube ingest status");
      streamStatus = streams.items?.[0]?.status?.streamStatus;
    }
    const lifeCycleStatus = item.status?.lifeCycleStatus, privacyStatus = item.status?.privacyStatus;
    const visibility = privacyStatus === "unlisted" ? " Unlisted: viewers need the broadcast link; it will not appear as a public channel broadcast."
      : privacyStatus === "private" ? " Private: only invited viewers can watch." : "";
    const message = lifeCycleStatus === "live" ? `YouTube confirms this broadcast is live.${visibility}`
      : lifeCycleStatus === "complete" || lifeCycleStatus === "revoked" ? "This YouTube broadcast has ended. Create another broadcast before streaming again."
      : streamStatus !== "active" ? `YouTube has not confirmed incoming video (${streamStatus ?? "unknown"}). Check the stream key and YouTube Studio ingest health.${visibility}`
      : item.contentDetails?.enableAutoStart === false ? `YouTube is receiving video. Click Go Live in YouTube Studio to publish this broadcast.${visibility}`
      : `YouTube is receiving video, but the broadcast is not live yet (${lifeCycleStatus ?? "pending"}). Check YouTube Studio.${visibility}`;
    const channelTitle = item.snippet?.channelId ? await youtubeChannelTitle(headers, item.snippet.channelId).catch(() => undefined) : undefined;
    return { ok: true, channelTitle, lifeCycleStatus, streamStatus, privacyStatus, liveChatId: item.snippet?.liveChatId, message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "YouTube broadcast status could not be verified." };
  }
};

const authorizeFacebook = async (
  payload: StreamingAuthorizationPayload
): Promise<StreamingAuthorizationResult> => {
  const credentials = resolveStreamingCredentials("facebook");
  const appId = credentials?.clientId;
  const appSecret = credentials?.clientSecret;
  const graphVersion = process.env.OPENCHURCH_FACEBOOK_GRAPH_VERSION || "v25.0";
  if (!appId || !appSecret) return { ok: false, message: "Open Settings → Streaming Accounts and enter the Facebook app ID and app secret." };
  const savedToken = payload.forceAccountSelection ? null : getStoredProviderToken("facebook");
  if (savedToken?.accessToken) {
    const profileResponse = await fetch(`https://graph.facebook.com/${graphVersion}/me?fields=id,name&access_token=${encodeURIComponent(savedToken.accessToken)}`);
    if (profileResponse.ok) {
      const profile = await profileResponse.json() as { name?: string };
      const account = profile.name?.trim() || "Facebook account";
      setStoredProviderToken("facebook", { ...savedToken, account });
      return { ok: true, account, message: "Facebook is connected with the saved account. Choose or create the Live event in Facebook, then paste its Server URL and Stream Key if Facebook does not provide them through your app permissions." };
    }
    clearStoredProviderToken("facebook");
  }
  const { code, redirectUri } = await waitForCode((callback, state) => {
    const url = new URL(`https://www.facebook.com/${graphVersion}/dialog/oauth`);
    url.search = new URLSearchParams({
      client_id: appId,
      redirect_uri: callback,
      response_type: "code",
      scope: "public_profile,email,pages_show_list,pages_read_engagement,publish_video",
      ...(payload.forceAccountSelection ? { auth_type: "rerequest" } : {}),
      state
    }).toString();
    return url.toString();
  });
  const tokenResponse = await fetch(`https://graph.facebook.com/${graphVersion}/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code })}`);
  if (!tokenResponse.ok) throw new Error("Facebook token exchange failed.");
  const token = await tokenResponse.json() as { access_token: string };
  const profileResponse = await fetch(`https://graph.facebook.com/${graphVersion}/me?fields=id,name&access_token=${encodeURIComponent(token.access_token)}`);
  if (!profileResponse.ok) throw new Error("Facebook account lookup failed.");
  const profile = await profileResponse.json() as { name?: string };
  const account = profile.name?.trim() || "Facebook account";
  setStoredProviderToken("facebook", { accessToken: token.access_token, account });
  return { ok: true, account, message: "Facebook connected. Choose or create the Live event in Facebook, then paste its Server URL and Stream Key if Facebook does not provide them through your app permissions." };
};

export const authorizeStreaming = async (payload: StreamingAuthorizationPayload) => {
  try {
    if (payload.provider !== "youtube") return await authorizeFacebook(payload);
    try {
      return await authorizeYouTube(payload);
    } catch (error) {
      // Only retry a rejected creation: no broadcast has been created yet.
      if (!(error instanceof YouTubePermissionError) || payload.forceAccountSelection) throw error;
      clearStoredProviderToken("youtube");
      return await authorizeYouTube({ ...payload, forceAccountSelection: true });
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Authorization failed." };
  }
};
