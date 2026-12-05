// Brownout analytics: counts named events in D1.
// POST {"name": "<event>"} from https://playbrownout.com -> events[name] += 1.

export interface Env {
	DB: D1Database;
}

// Only these origins may send events. Browsers always set Origin on cross-origin POST.
const ALLOWED_ORIGINS = new Set(["https://playbrownout.com", "https://www.playbrownout.com"]);

// Only these names are counted, so nobody can fill the table with junk rows.
// Keep this list in sync with EVENTS in lib/analytics.ts in the game repo.
const EVENTS = new Set([
	"visit",
	"game_started",
	"replay_started",
	"practice_started",
	"archive_started",
	"round_answered",
	"round_passed",
	"answer_tier_0",
	"answer_tier_1",
	"answer_tier_2",
	"answer_tier_3",
	"answer_tier_4",
	"suggestion_shown",
	"answer_rejected",
	"game_completed",
	"practice_completed",
	"scorecard_copied",
	"guide_opened",
	"archive_opened",
	"sound_on",
	"sound_off",
	"score_posted",
]);

const MAX_BODY_BYTES = 256;

function corsHeaders(origin: string): HeadersInit {
	return {
		"access-control-allow-origin": origin,
		"access-control-allow-methods": "POST, OPTIONS",
		"access-control-allow-headers": "content-type",
		vary: "origin",
	};
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const origin = request.headers.get("origin") ?? "";
		if (!ALLOWED_ORIGINS.has(origin)) {
			return new Response("Forbidden", { status: 403 });
		}

		if (request.method === "OPTIONS") {
			return new Response(null, { status: 204, headers: corsHeaders(origin) });
		}
		if (request.method !== "POST") {
			return new Response("Method not allowed", { status: 405, headers: corsHeaders(origin) });
		}

		const text = await request.text();
		if (text.length > MAX_BODY_BYTES) {
			return new Response("Payload too large", { status: 413, headers: corsHeaders(origin) });
		}

		let name: unknown;
		try {
			name = (JSON.parse(text) as { name?: unknown } | null)?.name;
		} catch {
			return new Response("Invalid JSON", { status: 400, headers: corsHeaders(origin) });
		}
		if (typeof name !== "string" || !EVENTS.has(name)) {
			return new Response("Unknown event", { status: 400, headers: corsHeaders(origin) });
		}

		await env.DB.prepare(
			"INSERT INTO events (name, count) VALUES (?1, 1) ON CONFLICT(name) DO UPDATE SET count = count + 1",
		)
			.bind(name)
			.run();

		return new Response(null, { status: 204, headers: corsHeaders(origin) });
	},
};
