/**
 * Optional feature-detected adapter for Chrome's built-in AI APIs (Gemini Nano / Prompt API).
 *
 * Honesty rules:
 *  - Never assumes Chrome AI exists on Android or inside Android WebView.
 *  - Uses only official browser feature detection; never touches private model files.
 *  - PICO remains fully functional when unavailable.
 */

export interface ChromeAiCapabilities {
  promptApiAvailable: boolean;
  summarizerAvailable: boolean;
  statusDetail: string;
}

interface ChromeLanguageModelGlobal {
  availability?: () => Promise<string>;
}

interface ChromeSummarizerGlobal {
  availability?: () => Promise<string>;
}

export async function detectChromeBuiltInAi(): Promise<ChromeAiCapabilities> {
  if (typeof window === 'undefined') {
    return {
      promptApiAvailable: false,
      summarizerAvailable: false,
      statusDetail: 'Not running in a browser context.',
    };
  }

  const g = window as unknown as {
    LanguageModel?: ChromeLanguageModelGlobal;
    Summarizer?: ChromeSummarizerGlobal;
  };

  let promptApiAvailable = false;
  let summarizerAvailable = false;

  if (typeof g.LanguageModel?.availability === 'function') {
    try {
      const state = await g.LanguageModel.availability();
      promptApiAvailable = state === 'available' || state === 'readily';
    } catch {
      promptApiAvailable = false;
    }
  }

  if (typeof g.Summarizer?.availability === 'function') {
    try {
      const state = await g.Summarizer.availability();
      summarizerAvailable = state === 'available' || state === 'readily';
    } catch {
      summarizerAvailable = false;
    }
  }

  if (promptApiAvailable || summarizerAvailable) {
    return {
      promptApiAvailable,
      summarizerAvailable,
      statusDetail: `Detected browser built-in AI (Prompt API: ${promptApiAvailable ? 'ready' : 'unavailable'}, Summarizer: ${summarizerAvailable ? 'ready' : 'unavailable'}).`,
    };
  }

  const isAndroid = /Android/i.test(navigator.userAgent);
  return {
    promptApiAvailable: false,
    summarizerAvailable: false,
    statusDetail: isAndroid
      ? 'Chrome built-in AI APIs are not supported in Android WebView and are unavailable on this browser. PICO continues using local tools and the free-tier server proxy.'
      : 'Chrome built-in AI (LanguageModel / Summarizer) is not available in this browser or device. PICO continues using local tools and the free-tier server proxy.',
  };
}
