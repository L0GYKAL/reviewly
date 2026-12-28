import { Schema } from "effect";
import * as S from "@/effect/schema";

// A damaged or incompatible section must not prevent the diff or other
// sections from opening offline. Missing data differs from an empty response.
function section<T>(decode: (raw: unknown) => T, value: unknown) {
  if (value === undefined) return undefined;
  try {
    return decode(value);
  } catch {
    return undefined;
  }
}

export function offlineDiscussion(raw: unknown) {
  const saved = (raw ?? {}) as Record<string, unknown>;
  return {
    comments: section(Schema.decodeUnknownSync(Schema.Array(S.ReviewComment)), saved.comments),
    threads: section(Schema.decodeUnknownSync(Schema.Array(S.ReviewThreadGraphQL)), saved.threads),
    reviews: section(Schema.decodeUnknownSync(Schema.Array(S.Review)), saved.reviews),
    discussion: section(Schema.decodeUnknownSync(Schema.Array(S.IssueComment)), saved.discussion),
  };
}
