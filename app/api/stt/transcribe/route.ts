/**
 * POST raw 16 kHz mono signed 16-bit PCM → { text }. Audio never leaves the
 * machine. `?language=pt-BR` (BCP-47; only the primary subtag is used).
 */
import { localSttAvailable, transcribeLocal } from "@/src/server/local-stt";

const MAX_BYTES = 16_000 * 2 * 60 * 15; // 15 minutes

export async function POST(request: Request) {
	if (!localSttAvailable()) return Response.json({ message: "Local transcription is not available" }, { status: 503 });
	const body = Buffer.from(await request.arrayBuffer());
	if (body.length === 0) return Response.json({ text: "" });
	if (body.length > MAX_BYTES) return Response.json({ message: "Recording too long" }, { status: 413 });
	const language = new URL(request.url).searchParams.get("language")?.split("-")[0]?.toLowerCase() || null;
	try {
		return Response.json({ text: await transcribeLocal(body.length % 2 ? body.subarray(0, body.length - 1) : body, language) });
	} catch (error) {
		return Response.json({ message: error instanceof Error ? error.message : "Local transcription failed" }, { status: 502 });
	}
}
