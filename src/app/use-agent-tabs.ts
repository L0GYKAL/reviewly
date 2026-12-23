import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useRef } from "react";
import { isNative } from "@/effect/Tauri";
import { agentTab } from "@/lib/agent-tabs";
import type { ReviewTab } from "@/lib/review-tabs";

interface State {
  host: string;
  ready: boolean;
  tabs: readonly ReviewTab[];
  active?: string;
  select: (tab: ReviewTab) => void;
}

type Message = { request: Record<string, unknown>; reply: string };

export function useAgentTabs(state: State) {
  const latest = useRef(state);
  useLayoutEffect(() => { latest.current = state; });
  useEffect(() => {
    if (!isNative() || !state.ready) return;
    let disposed = false;
    const subscription = listen<Message>("reviewly-request", async ({ payload }) => {
      if (disposed || !/^reviewly-answer-\d+$/.test(payload.reply)) return;
      const answer = (value: object) => emit(payload.reply, value);
      const { tabs, active, select, host } = latest.current;
      const request = payload.request;
      if (request?.op === "list") {
        return answer({ tabs: tabs.map((tab) => ({ ...tab, active: active === tab.key })) });
      }
      const target = request && agentTab(request, host, tabs);
      if (!target) return answer({ error: "Unknown tab, invalid review target or different GitHub host" });
      const existing = tabs.find((tab) => tab.key === target.key);
      select(existing ?? target);
      // Confirm against the mounted tab strip, including after a lazy route load.
      const deadline = Date.now() + 12000;
      do {
        const tab = latest.current.tabs.find((item) => item.key === target.key);
        if (!disposed && tab && latest.current.active === tab.key) {
          return answer({ action: existing ? "focused" : "opened", tab });
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      } while (!disposed && Date.now() < deadline);
      return answer({ error: "Tab activation was not confirmed. Check the tab list." });
    });
    void subscription.then(() => {
      if (!disposed) return invoke("agent_ready");
    }).catch((error) => console.warn("Reviewly tab control unavailable", error));
    return () => {
      disposed = true;
      void subscription.then((unlisten) => unlisten());
    };
  }, [state.ready]);
}
