import type { AiProgress } from "@/effect/services/Ai";

export function guidedStatus(found: number, characters: number, progress: Pick<AiProgress, "phase" | "provider"> | null) {
  if (found) return `${found} stop${found === 1 ? "" : "s"} so far`;
  if (characters) return `${characters} characters received`;
  if (!progress || progress.phase === "starting") return "Starting review…";
  if (progress.phase === "complete") return "Preparing review stops…";
  if (progress.provider === "codex" && progress.phase === "command") return "Running a local command…";
  return "Analyzing the diff…";
}
