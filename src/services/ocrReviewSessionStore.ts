import type {
  AssistedOcrExecutionResult,
  ConfirmedOcrReviewResult,
  OcrReviewDraftState,
  OcrReviewSession,
} from '../types/ocr';
import { createInitialOcrReviewDraft } from './ocrReviewHelper';

const MAX_OCR_REVIEW_SESSIONS = 5;
const sessions = new Map<string, OcrReviewSession>();
let sessionCounter = 0;

/**
 * In-memory session store for the Phase E OCR Review workflow.
 *
 * Keeps non-serializable OCR execution artifacts (photos, ML Kit blocks,
 * Gemini response, reconciled evidence, and in-progress pharmacist edits)
 * cleanly in memory across React Navigation transitions without writing
 * anything to the database or persisting packaging photographs.
 */
export function createOcrReviewSession(
  execution: AssistedOcrExecutionResult,
): string {
  // Bounded FIFO/LRU eviction to prevent unbounded memory growth across scans (AUD-025)
  while (sessions.size >= MAX_OCR_REVIEW_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey === undefined) break;
    sessions.delete(oldestKey);
  }
  sessionCounter += 1;
  const sessionId = `ocr-review-${Date.now()}-${sessionCounter}`;
  sessions.set(sessionId, {
    sessionId,
    createdAt: new Date().toISOString(),
    execution,
    draft: createInitialOcrReviewDraft(),
    confirmedResult: null,
    lastAppliedConfirmedAt: null,
  });
  return sessionId;
}

export function getOcrReviewSession(sessionId: string): OcrReviewSession | null {
  return sessions.get(sessionId) ?? null;
}

export function updateOcrReviewSessionDraft(
  sessionId: string,
  draft: OcrReviewDraftState,
): void {
  const existing = sessions.get(sessionId);
  if (!existing) return;
  sessions.set(sessionId, {
    ...existing,
    draft,
  });
}

export function updateOcrReviewSessionExecution(
  sessionId: string,
  execution: AssistedOcrExecutionResult,
): void {
  const existing = sessions.get(sessionId);
  if (!existing) return;
  sessions.set(sessionId, {
    ...existing,
    execution,
  });
}

export function confirmOcrReviewSession(
  sessionId: string,
  confirmedResult: ConfirmedOcrReviewResult,
  draft: OcrReviewDraftState,
): void {
  const existing = sessions.get(sessionId);
  if (!existing) return;
  sessions.set(sessionId, {
    ...existing,
    draft: {
      ...draft,
      isConfirmed: true,
    },
    confirmedResult,
  });
}

export function markOcrReviewSessionApplied(
  sessionId: string,
  confirmedAt: string,
): void {
  const existing = sessions.get(sessionId);
  if (!existing) return;
  sessions.set(sessionId, {
    ...existing,
    lastAppliedConfirmedAt: confirmedAt,
  });
}

export function deleteOcrReviewSession(sessionId: string): void {
  sessions.delete(sessionId);
}

export function clearAllOcrReviewSessions(): void {
  sessions.clear();
  sessionCounter = 0;
}
