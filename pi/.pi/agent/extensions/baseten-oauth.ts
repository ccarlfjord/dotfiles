// Adds browser sign-in to Pi's built-in baseten provider via the same OAuth
// device flow and client that `baseten auth login --web` uses.

import type { OAuthCredentials, OAuthLoginCallbacks } from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CLIENT_ID = "baseten-cli";
const AUTHORIZE_URL = "https://api.baseten.co/v1/users/auth/device/authorize";
const TOKEN_URL = "https://api.baseten.co/v1/users/auth/device/token";

interface DeviceAuthorization {
	device_code: string;
	user_code: string;
	verification_uri: string;
	verification_uri_complete?: string;
	expires_in?: number;
	interval?: number;
}

interface TokenResponse {
	access_token?: string;
	refresh_token?: string;
	expires_in?: number;
}

interface TokenError {
	error?: string;
	error_description?: string;
	interval?: number;
}

function postForm(url: string, fields: Record<string, string>, signal: AbortSignal): Promise<Response> {
	return fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: new URLSearchParams(fields),
		signal,
	});
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(new Error("Login cancelled"));
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error("Login cancelled"));
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

async function readJson<T>(response: Response): Promise<T> {
	const text = await response.text();
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(`Unexpected response from Baseten (HTTP ${response.status}): ${text.trim().slice(0, 200)}`);
	}
}

function credentialFrom(token: TokenResponse, previousRefresh: string): OAuthCredentials {
	if (!token.access_token) throw new Error("Baseten returned no access token");
	return {
		access: token.access_token,
		refresh: token.refresh_token ?? previousRefresh,
		expires: Date.now() + (token.expires_in ?? 3600) * 1000,
	};
}

function describeTokenError(body: TokenError): string {
	if (body.error_description) return body.error_description;
	switch (body.error) {
		case "access_denied":
			return "Baseten sign-in was denied";
		case "expired_token":
		case "invalid_grant":
			return "Baseten sign-in code was rejected or expired; run /login again";
		default:
			return body.error ? `Baseten sign-in failed (${body.error})` : "Baseten sign-in failed";
	}
}

async function login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
	const signal = callbacks.signal ?? new AbortController().signal;

	const startRes = await postForm(AUTHORIZE_URL, { client_id: CLIENT_ID }, signal);
	if (!startRes.ok) throw new Error(`Starting Baseten sign-in failed: ${describeTokenError(await readJson<TokenError>(startRes))}`);
	const device = await readJson<DeviceAuthorization>(startRes);

	callbacks.onDeviceCode({
		userCode: device.user_code,
		verificationUri: device.verification_uri_complete ?? device.verification_uri,
		intervalSeconds: device.interval,
		expiresInSeconds: device.expires_in,
	});

	const deadline = Date.now() + (device.expires_in ?? 300) * 1000;
	let intervalMs = Math.max(1000, Math.floor((device.interval ?? 5) * 1000));

	for (;;) {
		await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())), signal);
		if (Date.now() >= deadline) throw new Error("Baseten sign-in timed out; run /login again");

		const res = await postForm(
			TOKEN_URL,
			{
				grant_type: "urn:ietf:params:oauth:grant-type:device_code",
				device_code: device.device_code,
				client_id: CLIENT_ID,
			},
			signal,
		);
		const body = await readJson<TokenResponse & TokenError>(res);
		if (res.ok) return credentialFrom(body, "");

		if (body.error === "authorization_pending") continue;
		if (body.error === "slow_down") {
			intervalMs = body.interval ? Math.max(1000, body.interval * 1000) : intervalMs + 5000;
			continue;
		}
		throw new Error(describeTokenError(body));
	}
}

async function refreshToken(credentials: OAuthCredentials, signal: AbortSignal): Promise<OAuthCredentials> {
	if (!credentials.refresh) throw new Error("No Baseten refresh token; sign in again with /login baseten");

	const res = await postForm(
		TOKEN_URL,
		{
			grant_type: "refresh_token",
			refresh_token: credentials.refresh,
			client_id: CLIENT_ID,
		},
		signal,
	);
	if (!res.ok) throw new Error(`Baseten token refresh failed: ${describeTokenError(await readJson<TokenError>(res))}`);
	return credentialFrom(await readJson<TokenResponse>(res), credentials.refresh);
}

export default function (pi: ExtensionAPI) {
	pi.registerProvider("baseten", {
		oauth: {
			name: "Baseten (browser sign-in)",
			login,
			refreshToken,
			getApiKey: (credential) => credential.access,
		},
	});
}
