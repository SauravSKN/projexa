import { useEffect, useRef, useState } from 'react';
import { cn } from './ui';

export type VideoBackgroundTheme = 'auth' | 'student' | 'mentor' | 'admin';

export const VIDEO_BACKGROUND_SOURCES: Record<VideoBackgroundTheme, string> = {
  auth: '/videos/color-flow-2-preview.mp4',
  student: '/videos/color-flow-2-preview.mp4',
  mentor: '/videos/color-flow-1-preview.mp4',
  admin: '/videos/warm-color-flow-preview.mp4',
};

interface NetworkInformationLike {
  saveData?: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

interface NavigatorWithConnection extends Navigator {
  connection?: NetworkInformationLike;
}

function getPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (navigator as NavigatorWithConnection).connection?.saveData === true;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(getPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return reduced;
}

function useSaveData(): boolean {
  const [saveData, setSaveData] = useState<boolean>(getSaveDataEnabled);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const connection = (navigator as NavigatorWithConnection).connection;
    if (!connection) return;
    const onChange = () => setSaveData(connection.saveData === true);
    setSaveData(connection.saveData === true);
    if (typeof connection.addEventListener === 'function' && typeof connection.removeEventListener === 'function') {
      connection.addEventListener('change', onChange);
      return () => connection.removeEventListener?.('change', onChange);
    }
    return undefined;
  }, []);

  return saveData;
}

export interface VideoBackgroundProps {
  theme: VideoBackgroundTheme;
  /** 'app' uses the light readable overlay behind frosted dashboards; 'auth' uses the richer violet scrim behind white auth branding. */
  variant?: 'app' | 'auth';
  /** Optional custom CSS background value for the tint overlay. */
  overlay?: string;
  className?: string;
}

export function VideoBackground({ theme, variant = 'app', overlay, className }: VideoBackgroundProps) {
  const reducedMotion = usePrefersReducedMotion();
  const saveData = useSaveData();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const src = VIDEO_BACKGROUND_SOURCES[theme];
  const hasFailed = failedSrc === src;
  const shouldRenderVideo = !reducedMotion && !saveData && !hasFailed;
  const isLoaded = shouldRenderVideo && loadedSrc === src;

  useEffect(() => {
    if (!shouldRenderVideo) {
      setLoadedSrc(null);
      return;
    }
    const video = videoRef.current;
    if (!video) return;

    video.defaultMuted = true;
    video.muted = true;

    const syncPlayback = () => {
      if (document.hidden) {
        video.pause();
      } else {
        void video.play().catch(() => {
          /* Autoplay may be blocked by browser policy; CSS gradient fallback remains visible underneath. */
        });
      }
    };

    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    return () => document.removeEventListener('visibilitychange', syncPlayback);
  }, [shouldRenderVideo, src]);

  const resolvedOverlay =
    overlay ?? (variant === 'auth' ? 'var(--auth-video-overlay)' : 'var(--video-overlay)');

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none fixed inset-0 z-0 overflow-hidden',
        variant === 'auth' && 'auth-gradient-bg',
        className,
      )}
      style={variant === 'auth' ? undefined : { background: 'var(--bg-video-fallback)' }}
    >
      {shouldRenderVideo && (
        <video
          key={src}
          ref={videoRef}
          src={src}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          tabIndex={-1}
          aria-hidden="true"
          onLoadedData={() => setLoadedSrc(src)}
          onCanPlay={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={cn(
            'h-full w-full object-cover transition-opacity duration-[400ms] ease-out',
            isLoaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      )}
      <div className="absolute inset-0" style={{ background: resolvedOverlay }} />
    </div>
  );
}
