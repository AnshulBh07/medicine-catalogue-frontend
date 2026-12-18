import { ApiError } from './api-client';

export type AiUiErrorCategory =
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'MODEL_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'REQUEST_TIMEOUT'
  | 'AUTHENTICATION_ERROR'
  | 'INVALID_REQUEST'
  | 'RESPONSE_VALIDATION_ERROR'
  | 'SERVICE_DISABLED'
  | 'UNKNOWN_ERROR';

export interface ClassifiedAiUiError {
  category: AiUiErrorCategory;
  title: string;
  message: string;
  canRetry: boolean;
  retryAfterSeconds?: number;
  severity: 'warning' | 'error';
}

interface StructuredAiErrorDetails {
  category?: string;
  retryable?: boolean;
  alreadyRetried?: boolean;
  retryAfterMs?: number;
  invalidModelConfig?: boolean;
  configError?: boolean;
}

function readStructuredDetails(
  details: ApiError['details'],
): StructuredAiErrorDetails | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return null;
  }
  return details as StructuredAiErrorDetails;
}

function toRetryAfterSeconds(retryAfterMs?: number): number | undefined {
  if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs <= 0) {
    return undefined;
  }
  return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

export function classifyAiUiError(
  error: unknown,
  context: 'research' | 'extraction' | 'invoice' = 'research',
): ClassifiedAiUiError {
  const manualFallbackHint =
    context === 'research'
      ? 'Your entered medicine information is preserved — you can close this dialog and fill fields manually.'
      : context === 'invoice'
        ? 'Your selected invoice photos are preserved — you can retry or enter purchase details manually.'
        : 'Your captured photos and local OCR results are preserved.';

  if (error instanceof ApiError) {
    const details = readStructuredDetails(error.details);
    const retryAfterSeconds = toRetryAfterSeconds(details?.retryAfterMs);
    const backendCategory = details?.category;

    if (error.code === 'AI_DISABLED') {
      return {
        category: 'SERVICE_DISABLED',
        title: 'AI Feature Disabled',
        message: `Gemini AI is currently disabled in server configuration. ${manualFallbackHint}`,
        canRetry: false,
        severity: 'warning',
      };
    }

    if (
      error.code === 'AI_NOT_CONFIGURED' ||
      error.code === 'AI_AUTH_ERROR' ||
      backendCategory === 'AUTHENTICATION_ERROR'
    ) {
      return {
        category: 'AUTHENTICATION_ERROR',
        title: 'AI Configuration Error',
        message: `Gemini AI authentication or API key configuration failed on the server. Contact an administrator to verify server AI settings. ${manualFallbackHint}`,
        canRetry: false,
        severity: 'error',
      };
    }

    if (error.statusCode === 401 || error.statusCode === 403 || error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN') {
      return {
        category: 'AUTHENTICATION_ERROR',
        title: 'Authorization Required',
        message:
          error.statusCode === 403
            ? 'Your account does not have permission for this AI operation.'
            : 'Your session needs to be refreshed. Please sign in again and retry.',
        canRetry: false,
        severity: 'error',
      };
    }

    if (details?.invalidModelConfig) {
      return {
        category: 'INVALID_REQUEST',
        title: 'Invalid AI Model Configuration',
        message: `The configured Gemini AI model is unavailable or unsupported on the server. Contact an administrator to update the AI model setting. ${manualFallbackHint}`,
        canRetry: false,
        severity: 'error',
      };
    }

    if (
      error.code === 'AI_QUOTA_EXCEEDED' ||
      backendCategory === 'QUOTA_EXHAUSTED'
    ) {
      return {
        category: 'QUOTA_EXHAUSTED',
        title: 'AI Quota Exhausted',
        message: `The server's Gemini AI usage quota has been reached. Contact an administrator to review API quota. ${manualFallbackHint}`,
        canRetry: false,
        severity: 'error',
      };
    }

    if (
      error.code === 'AI_RATE_LIMITED' ||
      backendCategory === 'RATE_LIMITED' ||
      error.statusCode === 429
    ) {
      const waitText = retryAfterSeconds
        ? `Please wait about ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} and tap Retry.`
        : 'Please wait a moment and tap Retry.';
      return {
        category: 'RATE_LIMITED',
        title: 'AI Service Busy (Rate Limited)',
        message: `Too many AI requests are currently in progress. ${waitText} ${manualFallbackHint}`,
        canRetry: true,
        retryAfterSeconds,
        severity: 'warning',
      };
    }

    if (
      error.code === 'REQUEST_TIMEOUT' ||
      error.code === 'AI_TIMEOUT' ||
      backendCategory === 'REQUEST_TIMEOUT' ||
      error.statusCode === 408 ||
      error.statusCode === 504
    ) {
      return {
        category: 'REQUEST_TIMEOUT',
        title: 'AI Request Timed Out',
        message: `The AI request took too long to complete. Tap Retry to try again. ${manualFallbackHint}`,
        canRetry: true,
        severity: 'warning',
      };
    }

    if (
      error.code === 'NETWORK_ERROR' ||
      error.code === 'AI_NETWORK_ERROR' ||
      backendCategory === 'NETWORK_ERROR' ||
      error.statusCode === 0
    ) {
      return {
        category: 'NETWORK_ERROR',
        title: 'Connection Problem',
        message: `Could not reach the AI service due to a network issue. Check your connection and tap Retry. ${manualFallbackHint}`,
        canRetry: true,
        severity: 'warning',
      };
    }

    if (
      error.code === 'AI_INVALID_RESPONSE' ||
      error.code === 'AI_SCHEMA_VALIDATION_FAILED' ||
      backendCategory === 'RESPONSE_VALIDATION_ERROR'
    ) {
      return {
        category: 'RESPONSE_VALIDATION_ERROR',
        title: 'Unexpected AI Response',
        message: `Gemini AI returned an incomplete or unexpected format. Tap Retry or enter details manually. ${manualFallbackHint}`,
        canRetry: true,
        severity: 'warning',
      };
    }

    if (
      backendCategory === 'INVALID_REQUEST' ||
      error.code === 'VALIDATION_ERROR' ||
      error.statusCode === 400 ||
      error.statusCode === 413 ||
      error.statusCode === 422
    ) {
      return {
        category: 'INVALID_REQUEST',
        title: 'Request Could Not Be Processed',
        message:
          error.message ||
          `The request payload was rejected. Check your entered details or image size and try again.`,
        canRetry: false,
        severity: 'error',
      };
    }

    if (
      error.code === 'AI_MODEL_UNAVAILABLE' ||
      backendCategory === 'MODEL_UNAVAILABLE' ||
      error.statusCode === 503
    ) {
      const waitText = retryAfterSeconds
        ? `Please wait about ${retryAfterSeconds}s and tap Retry.`
        : 'Please wait a moment and tap Retry.';
      return {
        category: 'MODEL_UNAVAILABLE',
        title: 'AI Model Temporarily Overloaded',
        message: `The Gemini AI model is experiencing temporary capacity issues. ${waitText} ${manualFallbackHint}`,
        canRetry: details?.retryable !== false,
        retryAfterSeconds,
        severity: 'warning',
      };
    }

    if (error.statusCode === 502 || error.statusCode === 500) {
      return {
        category: 'UNKNOWN_ERROR',
        title: 'AI Service Temporarily Unavailable',
        message: `${error.message || 'The server encountered a temporary error while contacting Gemini AI.'} ${manualFallbackHint}`,
        canRetry: details?.retryable !== false,
        severity: 'warning',
      };
    }

    return {
      category: 'UNKNOWN_ERROR',
      title: 'AI Request Failed',
      message: error.message || `Could not complete the AI request. ${manualFallbackHint}`,
      canRetry: details?.retryable !== false,
      severity: 'error',
    };
  }

  if (error instanceof Error) {
    const lower = error.message.toLowerCase();
    if (lower.includes('timeout') || lower.includes('timed out')) {
      return {
        category: 'REQUEST_TIMEOUT',
        title: 'AI Request Timed Out',
        message: `The AI request timed out. Tap Retry to try again. ${manualFallbackHint}`,
        canRetry: true,
        severity: 'warning',
      };
    }
    if (lower.includes('network') || lower.includes('connect') || lower.includes('fetch')) {
      return {
        category: 'NETWORK_ERROR',
        title: 'Connection Problem',
        message: `Unable to reach the server. Check your internet connection and tap Retry. ${manualFallbackHint}`,
        canRetry: true,
        severity: 'warning',
      };
    }
    return {
      category: 'UNKNOWN_ERROR',
      title: 'AI Request Failed',
      message: error.message || `Could not complete the AI request. ${manualFallbackHint}`,
      canRetry: true,
      severity: 'error',
    };
  }

  return {
    category: 'UNKNOWN_ERROR',
    title: 'AI Request Failed',
    message: `Could not complete the AI request. ${manualFallbackHint}`,
    canRetry: true,
    severity: 'error',
  };
}
