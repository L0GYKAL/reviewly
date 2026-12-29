import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { IconButton } from "@/components/icon-button";
import type * as S from "@/effect/schema";

import { lineId } from "./diff";
import { type SearchPin, findLinePins, searchPins } from "./virtual-diff";

const fileAnchor = (path: string) => `f-${path.replace(/[^a-z0-9]+/gi, "-")}`;

/**
 * ⌘F on a pull request: find in every diff on the page, including what you
 * unfolded. Matches get a hairline, the current one a raised row; ↵ and ⇧↵
 * walk them, esc puts everything back.
 */
export function FindBar({
  scrollRef,
  files,
  onJump,
  isOpen,
  onPins,
  onClose,
}: {
  scrollRef: React.RefObject<HTMLDivElement>;
  files: ReadonlyArray<S.PullFile>;
  onJump: (pin: SearchPin) => void;
  isOpen: (path: string) => boolean;
  onPins: (pins: SearchPin[], current: number) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [matches, setMatches] = useState<SearchPin[]>([]);
  const hits = useMemo(() => searchPins(matches, isOpen), [matches, isOpen]);
  const [selected, setSelected] = useState<SearchPin>();
  // Keep the same file selected when its lines merge or split during a fold.
  const i = useMemo(() => {
    if (!selected) return 0;
    const exact = hits.indexOf(selected);
    return exact >= 0 ? exact : Math.max(0, hits.findIndex((pin) => pin.path === selected.path));
  }, [hits, selected]);
  useEffect(() => onPins(hits, i), [onPins, hits, i]);
  useEffect(() => () => onPins([], 0), [onPins]);
  const latest = useRef({ onJump, isOpen });
  latest.current = { onJump, isOpen };
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      const needle = q.trim().toLowerCase();
      if (!needle) {
        setMatches([]);
        return;
      }
      const found: SearchPin[] = [];
      let index = 0;
      const searchChunk = () => {
        const end = Math.min(files.length, index + 12);
        for (; index < end; index++) {
          for (const pin of findLinePins(files[index], needle)) found.push(pin);
        }
        if (cancelled) return;
        if (index < files.length) setTimeout(searchChunk, 0);
        else {
          setMatches(found);
          setSelected(found[0]);
          const first = found[0];
          if (first) latest.current.onJump(latest.current.isOpen(first.path)
            ? first : { path: first.path, count: 1, fraction: 0 });
        }
      };
      searchChunk();
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, files]);

  // Only visible virtual rows exist in the DOM. Decorate those and repeat as the range changes.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const decorate = () => {
      for (const el of root.querySelectorAll("[data-hit]")) {
        el.removeAttribute("data-hit");
        el.removeAttribute("data-current");
      }
      hits.forEach(({ path, hit }, hitIndex) => {
        if (!hit) {
          const header = document.getElementById(fileAnchor(path))?.querySelector("header");
          header?.setAttribute("data-hit", "");
          if (hitIndex === i) header?.setAttribute("data-current", "");
          return;
        }
        const el = document.getElementById(lineId(fileAnchor(hit.path), hit.side, hit.line));
        const row = el?.closest("tr");
        row?.setAttribute("data-hit", "");
        if (hitIndex === i) row?.setAttribute("data-current", "");
      });
    };
    decorate();
    const observer = new MutationObserver(decorate);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hits, i, scrollRef]);

  useEffect(
    () => () => {
      const root = scrollRef.current;
      if (!root) return;
      for (const el of root.querySelectorAll("[data-hit]")) {
        el.removeAttribute("data-hit");
        el.removeAttribute("data-current");
      }
    },
    [scrollRef],
  );

  const step = (d: number) => {
    if (!hits.length) return;
    const pin = hits[(i + d + hits.length) % hits.length];
    setSelected(pin);
    onJump(pin);
  };

  return (
    <div
      role="search"
      className="absolute top-3 right-6 z-20 flex h-8 items-center gap-1 rounded-lg border border-edge bg-card pr-1 pl-2.5 shadow-[0_1px_2px_rgba(0,0,0,.3)]"
    >
      <Search className="size-3.5 text-ink-3" strokeWidth={2} />
      <input
        ref={input}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find in the diff"
        aria-label="Find in the diff"
        className="w-52 bg-transparent px-1.5 text-[12.5px] text-ink outline-none placeholder:text-ink-3"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
          if (e.key === "Escape") onClose();
        }}
      />
      <span className="tnum w-16 text-right text-[11.5px] text-ink-3" aria-live="polite">
        {q.trim() ? (hits.length ? `${i + 1} of ${hits.length}` : "none") : ""}
      </span>
      <IconButton size={6} label="Previous (⇧↵)" onClick={() => step(-1)} disabled={!hits.length}>
        <ChevronUp className="size-3.5" strokeWidth={2} />
      </IconButton>
      <IconButton size={6} label="Next (↵)" onClick={() => step(1)} disabled={!hits.length}>
        <ChevronDown className="size-3.5" strokeWidth={2} />
      </IconButton>
      <IconButton size={6} label="Close (esc)" onClick={onClose}>
        <X className="size-3.5" strokeWidth={2} />
      </IconButton>
    </div>
  );
}
