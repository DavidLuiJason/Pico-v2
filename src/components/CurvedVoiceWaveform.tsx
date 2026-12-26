import { useEffect, useRef } from 'react';
import { normalizeVoiceState, type LiveVoiceState } from '../pico/voiceSession';

interface CurvedVoiceWaveformProps {
  state: LiveVoiceState;
  /** Normalized microphone/audio level in [0, 1]. */
  audioLevel: number;
  className?: string;
  onClick?: () => void;
}

interface WaveParams {
  amp: number;
  freq: number;
  speed: number;
  primaryAlpha: number;
  midAlphaRatio: number;
  backAlphaRatio: number;
  primaryWidth: number;
  midWidth: number;
  backWidth: number;
  r: number;
  g: number;
  b: number;
}

function expSmooth(current: number, target: number, dt: number, rate: number): number {
  const alpha = 1 - Math.exp(-Math.max(0.001, dt) * rate);
  return current + (target - current) * alpha;
}

function getTargetParams(state: LiveVoiceState, level: number, maxAmp: number, phase: number): WaveParams {
  const canonical = normalizeVoiceState(state);
  switch (canonical) {
    case 'user_speaking':
      return {
        amp: Math.max(6, 6 + level * (maxAmp - 6)),
        freq: 2.25,
        speed: 2.75 + level * 1.9,
        primaryAlpha: 0.98,
        midAlphaRatio: 0.56,
        backAlphaRatio: 0.28,
        primaryWidth: 2.55,
        midWidth: 1.95,
        backWidth: 1.45,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'listening':
    case 'starting':
      return {
        amp: Math.max(4.5, 4.5 + level * (maxAmp - 4.5)),
        freq: 2.05,
        speed: 2.15 + level * 1.6,
        primaryAlpha: 0.92,
        midAlphaRatio: 0.54,
        backAlphaRatio: 0.27,
        primaryWidth: 2.35,
        midWidth: 1.85,
        backWidth: 1.4,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'user_paused':
      return {
        amp: Math.max(3.8, 3.8 + level * (maxAmp * 0.45)),
        freq: 1.85,
        speed: 1.55,
        primaryAlpha: 0.84,
        midAlphaRatio: 0.5,
        backAlphaRatio: 0.25,
        primaryWidth: 2.2,
        midWidth: 1.75,
        backWidth: 1.35,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'interrupting_assistant':
    case 'recovering_user_utterance':
      return {
        amp: Math.max(5.0, maxAmp * 0.34 + level * (maxAmp * 0.48)),
        freq: 2.3,
        speed: 2.35,
        primaryAlpha: 0.9,
        midAlphaRatio: 0.54,
        backAlphaRatio: 0.28,
        primaryWidth: 2.35,
        midWidth: 1.85,
        backWidth: 1.4,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'finalising_transcript':
    case 'submitting_user_message':
    case 'processing':
      return {
        amp: maxAmp * (0.28 + 0.08 * Math.sin(phase * 1.25)),
        freq: 1.55,
        speed: 1.6,
        primaryAlpha: 0.82,
        midAlphaRatio: 0.52,
        backAlphaRatio: 0.26,
        primaryWidth: 2.2,
        midWidth: 1.75,
        backWidth: 1.35,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'assistant_speaking':
      return {
        amp:
          maxAmp *
          (0.46 + 0.2 * Math.abs(Math.sin(phase * 1.2)) + 0.09 * Math.sin(phase * 2.1)),
        freq: 2.45,
        speed: 3.35,
        primaryAlpha: 0.98,
        midAlphaRatio: 0.58,
        backAlphaRatio: 0.3,
        primaryWidth: 2.5,
        midWidth: 1.95,
        backWidth: 1.45,
        r: 15,
        g: 98,
        b: 112,
      };
    case 'muted':
    case 'ending':
      return {
        amp: 1.5,
        freq: 1.25,
        speed: 0.45,
        primaryAlpha: 0.54,
        midAlphaRatio: 0.42,
        backAlphaRatio: 0.2,
        primaryWidth: 1.9,
        midWidth: 1.5,
        backWidth: 1.2,
        r: 82,
        g: 94,
        b: 107,
      };
    case 'error':
    case 'permission_required':
      return {
        amp: 2.1,
        freq: 1.55,
        speed: 0.55,
        primaryAlpha: 0.62,
        midAlphaRatio: 0.44,
        backAlphaRatio: 0.22,
        primaryWidth: 2.0,
        midWidth: 1.6,
        backWidth: 1.25,
        r: 82,
        g: 94,
        b: 107,
      };
    default: // idle
      return {
        amp: 3.0,
        freq: 1.8,
        speed: 1.15,
        primaryAlpha: 0.75,
        midAlphaRatio: 0.48,
        backAlphaRatio: 0.24,
        primaryWidth: 2.15,
        midWidth: 1.7,
        backWidth: 1.3,
        r: 15,
        g: 98,
        b: 112,
      };
  }
}

/**
 * Smooth, curved, 3-strand animated waveform matching PICO's teal visual identity.
 * Uses frame-rate-independent exponential interpolation for amplitude, frequency,
 * speed, opacity, stroke width, and color so state transitions feel fluid and calm
 * with zero abrupt jumps. Strictly preserves 3 strands (no extra lines).
 * Respects prefers-reduced-motion.
 */
export function CurvedVoiceWaveform({
  state,
  audioLevel,
  className = '',
  onClick,
}: CurvedVoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<LiveVoiceState>(state);
  const targetLevelRef = useRef<number>(audioLevel);
  const smoothedLevelRef = useRef<number>(0);
  const phaseRef = useRef<number>(0);
  const paramsRef = useRef<WaveParams>(getTargetParams(state, 0, 14, 0));

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    targetLevelRef.current = Math.max(0, Math.min(1, Number.isFinite(audioLevel) ? audioLevel : 0));
  }, [audioLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTime = performance.now();

    const drawWaveLayer = (
      width: number,
      midY: number,
      amplitude: number,
      frequency: number,
      phase: number,
      strokeStyle: string,
      lineWidth: number
    ) => {
      ctx.beginPath();
      const steps = Math.max(56, Math.floor(width / 2.5));
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const x = t * width;
        // Smooth raised-cosine envelope so curves taper seamlessly to zero at both edges
        const envelope = Math.sin(Math.PI * t);
        const shaped = envelope * envelope;
        const y =
          midY +
          Math.sin(t * Math.PI * 2 * frequency + phase) * amplitude * shaped +
          Math.sin(t * Math.PI * 4 * frequency - phase * 0.65) * amplitude * 0.18 * shaped;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssWidth = canvas.clientWidth || 180;
      const cssHeight = canvas.clientHeight || 44;
      const targetW = Math.max(1, Math.round(cssWidth * dpr));
      const targetH = Math.max(1, Math.round(cssHeight * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      // Frame-rate-independent jitter-filtered audio level smoothing
      const liveLevel = targetLevelRef.current;
      const levelRate = liveLevel > smoothedLevelRef.current ? 11 : 4.5;
      smoothedLevelRef.current = expSmooth(smoothedLevelRef.current, liveLevel, dt, levelRate);

      const maxAmp = Math.max(4, cssHeight * 0.36);
      const midY = cssHeight / 2;

      const desired = getTargetParams(
        stateRef.current,
        smoothedLevelRef.current,
        maxAmp,
        phaseRef.current
      );
      const cur = paramsRef.current;
      const paramRate = 5.5;
      const colorRate = 4.0;

      // Smoothly interpolate EVERY visual parameter to eliminate abrupt jumps
      cur.amp = expSmooth(cur.amp, desired.amp, dt, desired.amp > cur.amp ? 8.5 : 4.2);
      cur.freq = expSmooth(cur.freq, desired.freq, dt, paramRate);
      cur.speed = expSmooth(cur.speed, desired.speed, dt, paramRate);
      cur.primaryAlpha = expSmooth(cur.primaryAlpha, desired.primaryAlpha, dt, paramRate);
      cur.midAlphaRatio = expSmooth(cur.midAlphaRatio, desired.midAlphaRatio, dt, paramRate);
      cur.backAlphaRatio = expSmooth(cur.backAlphaRatio, desired.backAlphaRatio, dt, paramRate);
      cur.primaryWidth = expSmooth(cur.primaryWidth, desired.primaryWidth, dt, paramRate);
      cur.midWidth = expSmooth(cur.midWidth, desired.midWidth, dt, paramRate);
      cur.backWidth = expSmooth(cur.backWidth, desired.backWidth, dt, paramRate);
      cur.r = expSmooth(cur.r, desired.r, dt, colorRate);
      cur.g = expSmooth(cur.g, desired.g, dt, colorRate);
      cur.b = expSmooth(cur.b, desired.b, dt, colorRate);

      if (!prefersReducedMotion) {
        phaseRef.current += dt * cur.speed;
      }

      const phase = prefersReducedMotion ? 0.65 : phaseRef.current;
      const rgb = `${Math.round(cur.r)}, ${Math.round(cur.g)}, ${Math.round(cur.b)}`;

      // Gradual 3-strand layering: back softest, mid balanced, foreground crispest (exact 3 strands)
      drawWaveLayer(
        cssWidth,
        midY,
        cur.amp * 0.64,
        cur.freq * 0.88,
        phase * 0.78 + 1.15,
        `rgba(${rgb}, ${Math.max(0.1, cur.primaryAlpha * cur.backAlphaRatio)})`,
        cur.backWidth
      );

      drawWaveLayer(
        cssWidth,
        midY,
        cur.amp * 0.82,
        cur.freq * 1.1,
        -phase * 0.88 + 0.55,
        `rgba(${rgb}, ${Math.max(0.18, cur.primaryAlpha * cur.midAlphaRatio)})`,
        cur.midWidth
      );

      drawWaveLayer(
        cssWidth,
        midY,
        cur.amp,
        cur.freq,
        phase,
        `rgba(${rgb}, ${cur.primaryAlpha})`,
        cur.primaryWidth
      );

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const canonical = normalizeVoiceState(state);
  const ariaLabel =
    canonical === 'user_speaking'
      ? 'Voice chat hearing your speech'
      : canonical === 'user_paused'
        ? 'Voice chat holding during pause'
        : canonical === 'listening' || canonical === 'starting'
          ? 'Voice chat listening waveform'
          : canonical === 'recovering_user_utterance' || canonical === 'interrupting_assistant'
            ? 'Voice chat recovering your full message'
            : canonical === 'processing'
              ? 'Voice chat thinking waveform'
              : canonical === 'assistant_speaking'
                ? 'Voice chat speaking waveform. Tap to interrupt.'
                : canonical === 'muted'
                  ? 'Voice chat muted'
                  : canonical === 'permission_required'
                    ? 'Microphone permission required'
                    : canonical === 'error'
                      ? 'Voice chat encountered an error'
                      : 'Voice chat ready';

  const isInteractive = canonical === 'assistant_speaking' && typeof onClick === 'function';

  if (isInteractive) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        title="Tap to interrupt and speak"
        className={`relative flex h-11 w-full items-center justify-center rounded-full px-1 hover:bg-pico-accent-soft/60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pico-accent ${className}`}
      >
        <canvas ref={canvasRef} className="h-full w-full" />
      </button>
    );
  }

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={`relative flex h-11 w-full items-center justify-center rounded-full px-1 ${className}`}
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  );
}
