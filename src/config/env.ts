const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

if (!apiBaseUrl && process.env.NODE_ENV !== 'test') {
  console.warn(
    '[ENV WARNING] EXPO_PUBLIC_API_BASE_URL is not set. Please ensure your environment file (.env.development or .env.production) is present.',
  );
}

function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined) {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  return false;
}

export function isAiOcrEnabled(): boolean {
  return parseBooleanFlag(process.env.EXPO_PUBLIC_AI_OCR_ENABLED, false);
}

export const ENV = {
  API_BASE_URL: apiBaseUrl ? apiBaseUrl.replace(/\/+$/, '') : '',
  AI_OCR_ENABLED: isAiOcrEnabled(),
};
