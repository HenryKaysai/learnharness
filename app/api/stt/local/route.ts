/** Is the local transcription worker usable here? (see src/server/local-stt.ts) */
import { localSttAvailable, warmLocalStt } from "@/src/server/local-stt";

export async function GET() {
	const available = localSttAvailable();
	if (available) warmLocalStt();
	return Response.json({ available });
}
