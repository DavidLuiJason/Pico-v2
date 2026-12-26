/**
 * Provider-independent Image Generation contract and strict zero-cost enforcement.
 *
 * Verified status (2026-12):
 *  - Gemini Developer API image-generation endpoints (Flash Image / "Nano Banana" / Imagen)
 *    list Free Tier as NOT AVAILABLE and require a linked Google Cloud Billing account.
 *  - Consumer Gemini app free daily generations are NOT exposed to programmatic API keys.
 *  - PICO's server proxy uses `gemini-3.5-flash-lite` for text and image *understanding* only.
 *
 * Therefore, image generation is honestly marked unavailable under the strict zero-cost rule.
 * No fake preview, text-only substitute, or silent switch to a paid endpoint is ever permitted.
 */

export type ImageGenerationStatus =
  | 'unavailable_paid_api'
  | 'quota_exhausted'
  | 'consent_required_local_model'
  | 'available';

export interface GeneratedImageArtifact {
  bytesBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width?: number;
  height?: number;
  sizeBytes: number;
  providerName: string;
}

export interface ImageGenerationResult {
  ok: boolean;
  artifact?: GeneratedImageArtifact;
  status: ImageGenerationStatus | 'invalid_response' | 'error';
  message: string;
  billingRequired: boolean;
}

export interface ImageGenerationProvider {
  readonly providerName: string;
  readonly availableZeroCost: boolean;
  getStatus(): { status: ImageGenerationStatus; reason: string; billingRequired: boolean };
  generate(prompt: string, options?: { signal?: AbortSignal }): Promise<ImageGenerationResult>;
}

const ALLOWED_GENERATED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_GENERATED_BYTES = 8 * 1024 * 1024; // 8 MB safety ceiling

/**
 * Validate real returned image bytes & MIME type before any UI can show success.
 * Rejects text-only payloads, HTML errors, empty buffers, and unsupported MIME types.
 */
export function validateGeneratedImagePayload(payload: {
  bytesBase64?: unknown;
  mimeType?: unknown;
  providerName: string;
  quotaExhausted?: boolean;
}): ImageGenerationResult {
  if (payload.quotaExhausted) {
    return {
      ok: false,
      status: 'quota_exhausted',
      billingRequired: false,
      message:
        'Free-tier image generation quota is exhausted. PICO stopped requests and will not switch to a paid service.',
    };
  }

  if (typeof payload.mimeType !== 'string' || !ALLOWED_GENERATED_MIMES.has(payload.mimeType.toLowerCase())) {
    return {
      ok: false,
      status: 'invalid_response',
      billingRequired: false,
      message: 'Provider did not return a valid generated image (PNG, JPEG, or WebP).',
    };
  }

  if (typeof payload.bytesBase64 !== 'string' || payload.bytesBase64.trim().length < 32) {
    return {
      ok: false,
      status: 'invalid_response',
      billingRequired: false,
      message: 'Provider returned no image bytes (text-only responses are never treated as generated images).',
    };
  }

  const cleaned = payload.bytesBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  const estimatedBytes = Math.floor((cleaned.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes > MAX_GENERATED_BYTES) {
    return {
      ok: false,
      status: 'invalid_response',
      billingRequired: false,
      message: `Generated image size (${estimatedBytes} bytes) is outside allowed limits.`,
    };
  }

  // Verify magic-byte signature matches declared MIME type
  const head = cleaned.slice(0, 16);
  const mime = payload.mimeType.toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp';
  const matchesSignature =
    (mime === 'image/png' && head.startsWith('iVBORw0KGgo')) ||
    (mime === 'image/jpeg' && head.startsWith('/9j/')) ||
    (mime === 'image/webp' && head.startsWith('UklGR'));

  if (!matchesSignature) {
    return {
      ok: false,
      status: 'invalid_response',
      billingRequired: false,
      message: 'Returned bytes do not match the declared image format signature.',
    };
  }

  return {
    ok: true,
    status: 'available',
    billingRequired: false,
    message: 'Generated image validated.',
    artifact: {
      bytesBase64: cleaned,
      mimeType: mime,
      sizeBytes: estimatedBytes,
      providerName: payload.providerName,
    },
  };
}

/**
 * Honest default zero-cost provider used until a verified free API quota exists
 * or the user explicitly consents to downloading a compatible local open-source model.
 */
export class UnavailableZeroCostImageProvider implements ImageGenerationProvider {
  readonly providerName = 'None (zero-cost enforced)';
  readonly availableZeroCost = false;

  getStatus() {
    return {
      status: 'unavailable_paid_api' as const,
      billingRequired: false,
      reason:
        'Image generation is unavailable under the strict zero-cost rule. Gemini Developer API image-generation endpoints require a linked billing account (no free API tier), and no local open-source model is installed. Image analysis of photos you attach continues to work normally.',
    };
  }

  async generate(prompt: string): Promise<ImageGenerationResult> {
    void prompt;
    const status = this.getStatus();
    return {
      ok: false,
      status: status.status,
      billingRequired: false,
      message: status.reason,
    };
  }
}

export const defaultImageGenerationProvider: ImageGenerationProvider =
  new UnavailableZeroCostImageProvider();
