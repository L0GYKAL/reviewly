import { useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import { useEffect } from "react";

import { useOnline } from "@/app/online";
import { toast } from "@/app/toast";
import { TauriError } from "@/effect/errors";
import { run } from "@/effect/runtime";
import { authStore, useAuth } from "@/effect/services/Auth";
import { GitHub, type PrRef } from "@/effect/services/GitHub";
import { prefsStore, usePrefs } from "@/effect/services/Prefs";
import { persistedStore } from "@/effect/store";
import { hasBackend } from "@/effect/Tauri";
import { currentPullDiff } from "@/features/pr/branch-review-link";
import {
  publishableDrafts, reserveDraftPublication, reviewRefForHost, sentDraftsRemaining,
} from "@/features/pr/offline-drafts";
import { getReview, reviewStore, updateReview } from "@/features/pr/review-state";
import { storageKey } from "@/lib/demo";

const awaitingConnection = persistedStore("reviewly.drafts-awaiting-connection", true, (value) => value === true);
const marker = (id: string) => `<!-- reviewly-auto-drafts:${id} -->`;
let activeRun: Promise<void> | null = null;

function connectedTo(host: string, login: string) {
  const auth = authStore.get();
  return auth.signedIn && !auth.offline && !auth.loading && navigator.onLine &&
    auth.host.toLowerCase() === host && auth.viewer?.login.toLowerCase() === login;
}

function confirmPublication(key: string, id: string) {
  updateReview(key, (review) => {
    const pending = review.pendingDraftPublication;
    if (pending?.id !== id) return review;
    return { ...review, pendingDraftPublication: undefined, drafts: sentDraftsRemaining(review.drafts, pending.drafts) };
  });
}

async function publishedOnGitHub(ref: PrRef, id: string, login: string) {
  const reviews = await run(Effect.flatMap(GitHub, (github) => github.reviews(ref)));
  return reviews.some((review) => review.state !== "PENDING" && review.body?.includes(marker(id)) &&
    review.user.login.toLowerCase() === login);
}

/** A lost POST response leaves an attempt to reconcile. Only a definite rejection permits another POST. */
function rejectedBeforePublication(error: unknown) {
  return error instanceof TauriError && /^upstream github returned (400|401|403|404|422|429):/.test(error.message);
}

async function publishForPull(key: string, ref: PrRef, host: string, login: string) {
  const unlock = reserveDraftPublication(key);
  if (!unlock) return 0;
  try {
    const previous = getReview(key).pendingDraftPublication;
    if (previous) {
      if (previous.login !== login || !await publishedOnGitHub(ref, previous.id, login)) return 0;
      confirmPublication(key, previous.id);
    }
    if (!connectedTo(host, login) || !getReview(key).drafts.length) return 0;
    const { files, revision } = await currentPullDiff(ref);
    if (!connectedTo(host, login) || !prefsStore.get().publishDraftsOnReconnect) return 0;
    const prepared = publishableDrafts(getReview(key), files, revision, login);
    if (!prepared.length) return 0;

    const id = crypto.randomUUID();
    updateReview(key, (review) => ({
      ...review, pendingDraftPublication: { id, login, drafts: prepared.map(({ original }) => original) },
    }));
    // If local storage is full, don't send an operation we cannot reconcile after a restart.
    let persisted = false;
    try {
      const durable = JSON.parse(localStorage.getItem(storageKey("reviewly.v2.review")) ?? "null");
      persisted = durable?.prs?.[key]?.pendingDraftPublication?.id === id;
    } catch {
      // Storage may be locked or at quota.
    }
    if (!persisted) {
      updateReview(key, (review) => ({ ...review, pendingDraftPublication: undefined }));
      return 0;
    }

    try {
      await run(Effect.flatMap(GitHub, (github) => github.submitReview(ref, {
        event: "COMMENT",
        body: marker(id),
        commitId: revision.head,
        comments: prepared.map(({ mapped }) => ({
          body: mapped.body, path: mapped.path, line: mapped.line, side: mapped.side === "L" ? "LEFT" : "RIGHT",
          start_line: mapped.startLine ?? null,
          start_side: mapped.startLine == null ? null : mapped.side === "L" ? "LEFT" : "RIGHT",
        })),
      })));
    } catch (error) {
      if (rejectedBeforePublication(error)) {
        updateReview(key, (review) => review.pendingDraftPublication?.id === id
          ? { ...review, pendingDraftPublication: undefined } : review);
        return 0;
      }
      if (!connectedTo(host, login) || !await publishedOnGitHub(ref, id, login)) return 0;
    }

    confirmPublication(key, id);
    return prepared.length;
  } finally {
    unlock();
  }
}

export function usePublishDraftsOnReconnect() {
  const qc = useQueryClient();
  const auth = useAuth();
  const online = useOnline();
  const enabled = usePrefs((prefs) => prefs.publishDraftsOnReconnect);
  const host = auth.host.toLowerCase();
  const login = auth.viewer?.login.toLowerCase();

  useEffect(() => {
    if (!hasBackend() || !enabled) return;
    if (!online || auth.offline) {
      awaitingConnection.set(true);
      return;
    }
    if (!login) return;
    const publish = () => {
      if (!connectedTo(host, login) || !awaitingConnection.get() || activeRun) return;
      awaitingConnection.set(false);
      activeRun = (async () => {
        let published = 0;
        let retained = 0;
        for (const [key, review] of Object.entries(reviewStore.get().prs)) {
          if (!connectedTo(host, login) || !prefsStore.get().publishDraftsOnReconnect) break;
          const ref = reviewRefForHost(key, host);
          if (!ref || (!review.drafts.length && !review.pendingDraftPublication)) continue;
          try {
            const count = await publishForPull(key, ref, host, login);
            published += count;
            if (count) {
              void qc.invalidateQueries({ queryKey: ["pull", ref.owner, ref.repo, ref.number] });
            }
          } catch {
            // Keep drafts local when a PR can't be fetched or a send can't be confirmed.
          }
          retained += getReview(key).drafts.length;
        }
        if (published) toast.done(`Published ${published} draft comment${published === 1 ? "" : "s"}`);
        if (retained) toast.say("Some PR drafts stayed on this device", "Open the review to check their lines or publication status.");
      })().finally(() => { activeRun = null; });
    };
    publish();
    const timer = window.setInterval(publish, 15_000);
    return () => window.clearInterval(timer);
  }, [auth.loading, auth.offline, auth.signedIn, enabled, host, login, online, qc]);
}
