import { usePrefs } from "@/effect/services/Prefs";
import { codeMetrics } from "@/lib/code-size";

export function useCodeMetrics() {
  const size = usePrefs((p) => p.codeSize);
  const zoom = usePrefs((p) => p.zoom);
  return codeMetrics(size, zoom);
}
