import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RectangleHorizontal,
  PictureInPicture2,
  Captions,
  Settings,
  SkipForward,
  Repeat,
  FastForward,
  Rewind,
  Activity,
  Headphones,
  Check,
  Sparkles,
  Maximize2,
  X,
} from 'lucide-react';
import type { AppSettings, StreamFormat, VideoDetails, VideoItem } from '../types';
import { api, proxyAudioUrl, proxyHlsUrl, proxyStreamUrl, proxySubtitleUrl } from '../lib/api';
import { formatTimecode, parseVtt, type VttCue } from '../lib/format';

interface VideoPlayerProps {
  video: VideoDetails;
  settings: AppSettings;
  seekRequest?: { time: number; seq: number } | null;
  hasNext?: boolean;
  nextVideo?: VideoItem;
  onNext?: () => void;
  onPrev?: () => void;
  onProgress?: (seconds: number, duration: number) => void;
  theaterMode: boolean;
  onToggleTheater: () => void;
  minimized: boolean;
  onMinimize: () => void;
  onExpandFromMini: () => void;
  onCloseMini: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  shuffleActive?: boolean;
  onToggleShuffle?: () => void;
  liked?: boolean;
  onToggleLike?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  video,
  settings,
  seekRequest,
  hasNext,
  nextVideo,
  onNext,
  onPrev,
  onProgress,
  theaterMode,
  onToggleTheater,
  minimized,
  onMinimize,
  onExpandFromMini,
  onCloseMini,
  onUpdateSettings,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const hideControlsTimer = useRef<number | null>(null);
  const lastReportedRef = useRef<number>(0);
  const completedAffinityRef = useRef<boolean>(false);
  const lastSeekRequestSeqRef = useRef<number | null>(null);
  const wantsPlayRef = useRef<boolean>(false);
  const stallTimesRef = useRef<number[]>([]);
  const videoWaitingRef = useRef<boolean>(false);

  const manualOptions = useMemo(() => {
    const opts: { id: string; label: string; height: number; vcodec: string; mode: 'muxed' | 'adaptive' | 'audio'; video?: StreamFormat; audio?: StreamFormat }[] = [];
    if (video.isLive && video.liveManifestUrl) return opts;
    const bestAudio = video.audioFormats[0];

    if (bestAudio) {
      for (const vf of video.videoFormats) {
        opts.push({
          id: `adaptive-${vf.itag}`,
          label: `${vf.label}${vf.height >= 2160 ? ' 4K' : vf.height >= 1440 ? ' 2K' : vf.height >= 1080 ? ' HD' : ''}`,
          height: vf.height,
          vcodec: vf.vcodec,
          mode: 'adaptive',
          video: vf,
          audio: bestAudio,
        });
      }
    }

    for (const mf of video.muxedFormats) {
      if (!opts.some((o) => o.height === mf.height)) {
        opts.push({
          id: `muxed-${mf.itag}`,
          label: `${mf.label} (Fast)`,
          height: mf.height,
          vcodec: mf.vcodec,
          mode: 'muxed',
          video: mf,
        });
      }
    }

    if (bestAudio) {
      opts.push({
        id: 'audio-only',
        label: 'Audio only',
        height: 0,
        vcodec: 'none',
        mode: 'audio',
        audio: bestAudio,
      });
    }

    return opts;
  }, [video]);

  // Auto ABR: starts at fast 720p avc1 H.264 MP4 so video & audio load together in <1.5s!
  const [autoMaxHeight, setAutoMaxHeight] = useState<number>(() => {
    const conn = (navigator as any).connection;
    if (conn?.downlink && conn.downlink < 3) return 480;
    return 720;
  });

  const [selectedQualityId, setSelectedQualityId] = useState<string>('auto');

  const resolvedAutoOption = useMemo(() => {
    // Prefer H.264 (avc1) up to autoMaxHeight for fast hardware decode!
    const avcMatch = manualOptions.find(
      (o) => o.mode === 'adaptive' && o.height > 0 && o.height <= autoMaxHeight && o.vcodec.startsWith('avc1')
    );
    const adaptiveMatch = manualOptions.find(
      (o) => o.mode === 'adaptive' && o.height > 0 && o.height <= autoMaxHeight
    );
    return avcMatch || adaptiveMatch || manualOptions.find((o) => o.height > 0) || manualOptions[0];
  }, [manualOptions, autoMaxHeight]);

  const currentQuality = useMemo(() => {
    if (selectedQualityId === 'auto') return resolvedAutoOption;
    return manualOptions.find((q) => q.id === selectedQualityId) || resolvedAutoOption;
  }, [manualOptions, selectedQualityId, resolvedAutoOption]);

  useEffect(() => {
    setSelectedQualityId(
      settings.defaultQuality === 'auto'
        ? 'auto'
        : manualOptions.find((o) => String(o.height) === settings.defaultQuality)?.id || 'auto'
    );
    setAutoMaxHeight(settings.defaultQuality === 'auto' ? 720 : Number(settings.defaultQuality || 720));
    setCurrentTime(video.userState?.resumeAt > 5 && video.userState.resumeAt < video.duration - 10 ? video.userState.resumeAt : 0);
    setEndedCountdown(null);
    setSkippedNotice(null);
    completedAffinityRef.current = false;
    stallTimesRef.current = [];
    videoWaitingRef.current = false;
    setIsBuffering(true);
  }, [video.id, settings.defaultQuality, manualOptions]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(video.duration || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [settingsTab, setSettingsTab] = useState<'none' | 'main' | 'quality' | 'speed' | 'captions'>('none');
  const [showStats, setShowStats] = useState(false);

  const [activeSubLang, setActiveSubLang] = useState<string>('off');
  const [cues, setCues] = useState<VttCue[]>([]);
  const [activeCueText, setActiveCueText] = useState('');

  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState(0);
  const [seekRipple, setSeekRipple] = useState<{ dir: 'back' | 'fwd'; seq: number } | null>(null);
  const [skippedNotice, setSkippedNotice] = useState<{ category: string; returnTo: number } | null>(null);
  const skippedIdsRef = useRef<Set<string>>(new Set());
  const prevVideoIdRef = useRef<string>(video.id);
  const [endedCountdown, setEndedCountdown] = useState<number | null>(null);
  const [ambientColor, setAmbientColor] = useState<string>('rgba(103, 232, 249, 0.2)');

  useEffect(() => {
    skippedIdsRef.current.clear();
  }, [video.id]);

  useEffect(() => {
    if (!settings.ambientMode) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = video.thumbnail;
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 8;
        c.height = 8;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 8, 8);
        const data = ctx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0, count = 0;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          count++;
        }
        setAmbientColor(`rgba(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)}, 0.34)`);
      } catch {
        setAmbientColor('rgba(103, 232, 249, 0.2)');
      }
    };
  }, [video.thumbnail, settings.ambientMode]);

  useEffect(() => {
    if (activeSubLang === 'off') {
      setCues([]);
      setActiveCueText('');
      return;
    }
    const track = video.subtitles.find((s) => s.lang === activeSubLang);
    if (!track) return;
    let cancelled = false;
    fetch(proxySubtitleUrl(track.url))
      .then((r) => r.text())
      .then((text) => {
        if (!cancelled) setCues(parseVtt(text));
      })
      .catch(() => {
        if (!cancelled) setCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSubLang, video.subtitles]);

  useEffect(() => {
    if (cues.length === 0) {
      setActiveCueText('');
      return;
    }
    const match = cues.find((c) => currentTime >= c.start && currentTime <= c.end);
    setActiveCueText(match ? match.text : '');
  }, [currentTime, cues]);

  const isAdaptive = currentQuality?.mode === 'adaptive';
  const isAudioOnly = currentQuality?.mode === 'audio';
  const isLiveHls = Boolean(video.isLive && video.liveManifestUrl);

  const videoSrc = currentQuality?.video
    ? proxyStreamUrl(currentQuality.video.url, video.id, currentQuality.video.itag)
    : '';
  const audioNeedsTranscode = useMemo(() => {
    if (!currentQuality?.audio) return false;
    const format = currentQuality.audio;
    const mimeType = format.ext === 'm4a' || format.ext === 'mp4'
      ? `audio/mp4; codecs="${format.acodec}"`
      : `audio/${format.ext}; codecs="${format.acodec}"`;
    return !document.createElement('audio').canPlayType(mimeType);
  }, [currentQuality?.audio]);
  const audioSrc =
    (isAdaptive || isAudioOnly) && currentQuality?.audio
      ? audioNeedsTranscode
        ? proxyAudioUrl(video.id, currentQuality.audio.itag)
        : proxyStreamUrl(currentQuality.audio.url, video.id, currentQuality.audio.itag)
      : '';

  useEffect(() => {
    const element = videoRef.current;
    if (!isLiveHls || !video.liveManifestUrl || !element) return;

    const source = proxyHlsUrl(video.liveManifestUrl);
    let disposed = false;
    let hlsInstance: import('hls.js').default | null = null;
    let usingNativeHls = false;
    const attachLiveStream = async () => {
      const { default: Hls } = await import('hls.js/light');
      if (disposed) return;
      if (Hls.isSupported()) {
        const instance = new Hls({
          lowLatencyMode: true,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          maxBufferLength: 30,
          backBufferLength: 30,
        });
        hlsInstance = instance;
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) instance.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) instance.recoverMediaError();
          else instance.destroy();
        });
        instance.loadSource(source);
        instance.attachMedia(element);
      } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
        usingNativeHls = true;
        element.src = source;
      }
    };
    void attachLiveStream();

    return () => {
      disposed = true;
      hlsInstance?.destroy();
      if (usingNativeHls) {
        element.removeAttribute('src');
        element.load();
      }
    };
  }, [video.id, video.isLive, video.liveManifestUrl, isLiveHls]);

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    const effVol = muted ? 0 : volume;
    if (v) {
      v.volume = isAdaptive ? 0 : effVol;
      v.muted = isAdaptive ? true : muted;
      v.playbackRate = playbackRate;
      v.loop = loop;
    }
    if (a) {
      a.volume = effVol;
      a.muted = muted;
      a.playbackRate = playbackRate;
      a.loop = loop;
    }
  }, [volume, muted, playbackRate, loop, isAdaptive]);

  const seekTo = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(duration || video.duration || 99999, time));
      const v = videoRef.current;
      const a = audioRef.current;
      if (v && !isAudioOnly) v.currentTime = clamped;
      if (a && (isAdaptive || isAudioOnly)) a.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration, video.duration, isAdaptive, isAudioOnly]
  );

  useEffect(() => {
    if (!seekRequest || lastSeekRequestSeqRef.current === seekRequest.seq) return;
    lastSeekRequestSeqRef.current = seekRequest.seq;
    seekTo(seekRequest.time);
  }, [seekRequest?.seq, seekRequest?.time, seekTo]);

  const playAudioSafe = useCallback(
    async (a: HTMLAudioElement | null): Promise<boolean> => {
      if (!a) return false;
      a.muted = muted;
      a.volume = muted ? 0 : volume;
      a.playbackRate = playbackRate;
      try {
        await a.play();
        setAudioBlocked(false);
        return true;
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          setAudioBlocked(true);
        }
        return false;
      }
    },
    [muted, volume, playbackRate]
  );

  useEffect(() => {
    if (!audioBlocked) return;
    const unlock = () => {
      const a = audioRef.current;
      if (a && wantsPlayRef.current) {
        if (videoRef.current && isAdaptive) a.currentTime = videoRef.current.currentTime;
        void playAudioSafe(a);
      } else {
        setAudioBlocked(false);
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [audioBlocked, isAdaptive, playAudioSafe]);

  const togglePlay = useCallback(async () => {
    const v = videoRef.current;
    const a = audioRef.current;
    setEndedCountdown(null);

    if (isAudioOnly) {
      if (!a) return;
      if (a.paused) {
        wantsPlayRef.current = true;
        await playAudioSafe(a);
        setIsPlaying(true);
      } else {
        wantsPlayRef.current = false;
        a.pause();
        setIsPlaying(false);
      }
      return;
    }

    if (isAdaptive) {
      if (!a || !v) return;
      if (a.paused || v.paused) {
        wantsPlayRef.current = true;
        if (!v.paused && a.paused) {
          a.currentTime = v.currentTime;
          await playAudioSafe(a);
          setIsPlaying(true);
          return;
        }
        v.currentTime = a.currentTime || v.currentTime;
        await Promise.all([
          !document.hidden ? v.play().catch(() => {}) : Promise.resolve(),
          playAudioSafe(a),
        ]);
        setIsPlaying(true);
      } else {
        wantsPlayRef.current = false;
        a.pause();
        v.pause();
        setIsPlaying(false);
      }
      return;
    }

    if (!v) return;
    if (v.paused) {
      wantsPlayRef.current = true;
      await v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      wantsPlayRef.current = false;
      v.pause();
      setIsPlaying(false);
    }
  }, [isAdaptive, isAudioOnly, playAudioSafe]);

  // STRICT DUAL-SYNC START + SEAMLESS QUALITY SWAP:
  // Audio stays uninterrupted across quality swaps; on initial load waits until both streams buffer!
  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    const isSameVideoQualitySwap = prevVideoIdRef.current === video.id;
    prevVideoIdRef.current = video.id;
    if (!isSameVideoQualitySwap) {
      setAudioBlocked(false);
    }
    const resumeTime =
      !isSameVideoQualitySwap && !isLiveHls && video.userState?.resumeAt > 5 && video.userState.resumeAt < (video.duration || 0) - 10
        ? video.userState.resumeAt
        : 0;

    let started = false;
    const tryStartSynced = () => {
      if (started) return;
      if (isAudioOnly) {
        if (!a || a.readyState < 2) return;
        started = true;
        if (resumeTime > 0) a.currentTime = resumeTime;
        wantsPlayRef.current = true;
        setIsBuffering(false);
        void playAudioSafe(a).then((ok) => setIsPlaying(ok));
        return;
      }

      if (isLiveHls) {
        if (!v || v.readyState < 2) return;
        started = true;
        wantsPlayRef.current = true;
        setIsBuffering(false);
        v.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        return;
      }

      if (isAdaptive) {
        if (!v || !a) return;
        const videoReady = document.hidden ? true : v.readyState >= 2;
        const audioReady = a.readyState >= 2;
        if (!videoReady || !audioReady) return;
        started = true;
        if (resumeTime > 0) {
          v.currentTime = resumeTime;
          a.currentTime = resumeTime;
        } else if (isSameVideoQualitySwap) {
          v.currentTime = a.currentTime;
        }
        wantsPlayRef.current = true;
        setIsBuffering(false);
        Promise.all([
          !document.hidden ? v.play().catch(() => {}) : Promise.resolve(),
          a.paused ? playAudioSafe(a) : Promise.resolve(true),
        ]).then(() => setIsPlaying(true));
        return;
      }

      if (!v || v.readyState < 2) return;
      started = true;
      if (resumeTime > 0) v.currentTime = resumeTime;
      wantsPlayRef.current = true;
      setIsBuffering(false);
      v.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    };

    v?.addEventListener('canplay', tryStartSynced);
    a?.addEventListener('canplay', tryStartSynced);
    tryStartSynced();

    // Watchdog: if Auto quality video hasn't buffered in 3.5s, step down to faster resolution!
    const watchdog = window.setTimeout(() => {
      if (!started && selectedQualityId === 'auto' && autoMaxHeight > 360) {
        setAutoMaxHeight((h) => (h > 480 ? 480 : 360));
      }
    }, 3500);

    return () => {
      window.clearTimeout(watchdog);
      v?.removeEventListener('canplay', tryStartSynced);
      a?.removeEventListener('canplay', tryStartSynced);
    };
  }, [video.id, selectedQualityId, isAdaptive, isAudioOnly, isLiveHls, autoMaxHeight, playAudioSafe]);

  // Rock-solid audio recovery watchdog: ensures audio NEVER drops out silently while video is playing
  useEffect(() => {
    if (!isAdaptive || isAudioOnly || isLiveHls) return;
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (!v || !a || !wantsPlayRef.current) return;
      if (!v.paused && a.paused && !a.ended && a.readyState >= 2) {
        a.currentTime = v.currentTime;
        void playAudioSafe(a);
      }
    }, 350);
    return () => window.clearInterval(timer);
  }, [isAdaptive, isAudioOnly, isLiveHls, playAudioSafe]);

  const handleVideoWaiting = () => {
    setIsBuffering(true);
    videoWaitingRef.current = true;

    if (isLiveHls) return;
    if (selectedQualityId !== 'auto') return;
    const now = Date.now();
    stallTimesRef.current = [...stallTimesRef.current.filter((t) => now - t < 15000), now];
    if (stallTimesRef.current.length >= 2 && autoMaxHeight > 480) {
      stallTimesRef.current = [];
      const savedT = audioRef.current?.currentTime ?? videoRef.current?.currentTime ?? currentTime;
      setAutoMaxHeight((h) => (h > 720 ? 720 : 480));
      setTimeout(() => {
        if (videoRef.current) videoRef.current.currentTime = savedT;
      }, 80);
    }
  };

  const handleVideoPlaying = () => {
    setIsBuffering(false);
    videoWaitingRef.current = false;
    setIsPlaying(true);
    if (isAdaptive && audioRef.current && !audioRef.current.paused && videoRef.current) {
      const drift = Math.abs(videoRef.current.currentTime - audioRef.current.currentTime);
      if (drift > 0.4) videoRef.current.currentTime = audioRef.current.currentTime;
    }
    if (isAdaptive && audioRef.current && wantsPlayRef.current && audioRef.current.paused) {
      audioRef.current.currentTime = videoRef.current?.currentTime || audioRef.current.currentTime;
      void playAudioSafe(audioRef.current);
    }
  };

  const switchQuality = (newId: string) => {
    const savedTime = audioRef.current?.currentTime ?? videoRef.current?.currentTime ?? currentTime;
    const wasPlaying = isPlaying;
    setSelectedQualityId(newId);
    setSettingsTab('none');
    setIsBuffering(true);
    setTimeout(() => {
      const v = videoRef.current;
      if (v) v.currentTime = savedTime;
      if (wasPlaying && v && !document.hidden) v.play().catch(() => {});
    }, 100);
  };

  const handleTimeUpdate = () => {
    const primary = isAudioOnly
      ? audioRef.current
      : isAdaptive
      ? audioRef.current && !audioRef.current.paused
        ? audioRef.current
        : videoRef.current
      : videoRef.current;
    if (!primary) return;
    const t = primary.currentTime;
    const d = Number.isFinite(primary.duration) ? primary.duration : video.duration || 0;
    setCurrentTime(t);
    if (d > 0) setDuration(d);

    // Always clear stuck loading spinner once playback is advancing
    if (!primary.paused && primary.readyState >= 2) {
      setIsBuffering(false);
    }

    // Ensure audio never stays silently paused while video is playing
    if (isAdaptive && !document.hidden && videoRef.current && audioRef.current && !videoRef.current.paused && audioRef.current.paused && wantsPlayRef.current) {
      audioRef.current.currentTime = videoRef.current.currentTime;
      void playAudioSafe(audioRef.current);
    }

    if (primary.buffered.length > 0) {
      setBufferedEnd(primary.buffered.end(primary.buffered.length - 1));
    }

    // Audio is Master Clock: only sync <video> gently if visible & drifted > 0.4s
    if (isAdaptive && !document.hidden && videoRef.current && audioRef.current && !audioRef.current.paused && !videoWaitingRef.current) {
      const drift = Math.abs(videoRef.current.currentTime - audioRef.current.currentTime);
      if (drift > 0.4) {
        videoRef.current.currentTime = audioRef.current.currentTime;
      }
    }

    if (settings.sponsorBlock && video.sponsorSegments.length > 0) {
      for (const seg of video.sponsorSegments) {
        if (!skippedIdsRef.current.has(seg.UUID) && t >= seg.segment[0] && t < seg.segment[1] - 0.5) {
          skippedIdsRef.current.add(seg.UUID);
          seekTo(seg.segment[1]);
          setSkippedNotice({ category: seg.category, returnTo: seg.segment[0] });
          setTimeout(() => setSkippedNotice(null), 5000);
          break;
        }
      }
    }

    if (Math.abs(t - lastReportedRef.current) >= 4) {
      lastReportedRef.current = t;
      onProgress?.(t, d);
      try {
        localStorage.setItem(
          'velotube_last_session',
          JSON.stringify({
            id: video.id,
            title: video.title,
            channelName: video.channelName,
            thumbnail: video.thumbnail,
            time: Math.floor(t),
            updatedAt: Date.now(),
          })
        );
      } catch {
        // ignore
      }
    }

    if (!completedAffinityRef.current && t > 45 && (d <= 0 || t / d >= 0.45)) {
      completedAffinityRef.current = true;
      api.recordAffinity({ action: 'watch_complete', videoId: video.id, title: video.title, channelName: video.channelName }).catch(() => {});
    }
  };

  useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: video.title,
        artist: video.channelName,
        album: 'VeloTube',
        artwork: [{ src: video.thumbnail, sizes: '480x360', type: 'image/jpeg' }],
      });
      navigator.mediaSession.setActionHandler('play', () => {
        wantsPlayRef.current = true;
        if (isAdaptive || isAudioOnly) audioRef.current?.play().catch(() => {});
        if (!isAudioOnly && !document.hidden) videoRef.current?.play().catch(() => {});
        setIsPlaying(true);
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        wantsPlayRef.current = false;
        videoRef.current?.pause();
        audioRef.current?.pause();
        setIsPlaying(false);
      });
      navigator.mediaSession.setActionHandler('nexttrack', hasNext && onNext ? () => onNext() : null);
      navigator.mediaSession.setActionHandler('previoustrack', onPrev ? () => onPrev() : null);
      navigator.mediaSession.setActionHandler('seekbackward', () => seekTo(currentTime - 10));
      navigator.mediaSession.setActionHandler('seekforward', () => seekTo(currentTime + 10));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seekTo(details.seekTime);
      });
    }
  }, [video.id, video.title, video.channelName, video.thumbnail, hasNext, onNext, onPrev, isAdaptive, isAudioOnly]);

  useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    }
  }, [isPlaying]);

  useEffect(() => {
    const onVisibilityChange = () => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (document.visibilityState === 'hidden') {
        if (settings.backgroundPlay && wantsPlayRef.current && isAdaptive) {
          v?.pause();
          if (a && a.paused) a.play().catch(() => {});
        }
      } else if (document.visibilityState === 'visible') {
        if (wantsPlayRef.current && isAdaptive && v && a && !a.paused) {
          v.currentTime = a.currentTime;
          v.play().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [settings.backgroundPlay, isAdaptive]);

  const handleEnded = () => {
    setIsPlaying(false);
    if (loop) return;
    if (settings.autoplay && hasNext && onNext) {
      if (minimized || document.hidden) onNext();
      else setEndedCountdown(4);
    }
  };

  useEffect(() => {
    if (endedCountdown === null) return;
    if (endedCountdown <= 0) {
      setEndedCountdown(null);
      onNext?.();
      return;
    }
    const timer = window.setTimeout(() => setEndedCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(timer);
  }, [endedCountdown, onNext]);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) containerRef.current.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const bumpSeek = useCallback(
    (delta: number) => {
      seekTo(currentTime + delta);
      setSeekRipple({ dir: delta < 0 ? 'back' : 'fwd', seq: Date.now() });
      setTimeout(() => setSeekRipple(null), 650);
    },
    [currentTime, seekTo]
  );

  useEffect(() => {
    if (minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const key = e.key.toLowerCase();
      if (key === ' ' || key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (key === 'j') {
        e.preventDefault();
        bumpSeek(-10);
      } else if (key === 'l') {
        e.preventDefault();
        bumpSeek(10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        bumpSeek(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        bumpSeek(5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.min(1, +(v + 0.05).toFixed(2)));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => Math.max(0, +(v - 0.05).toFixed(2)));
      } else if (key === 'm') setMuted((m) => !m);
      else if (key === 'f') toggleFullscreen();
      else if (key === 't') onToggleTheater();
      else if (key === 'i') onMinimize();
      else if (key === 'c' && video.subtitles.length > 0) {
        setActiveSubLang((curr) => (curr === 'off' ? video.subtitles[0].lang : 'off'));
      } else if (key === 'n' && hasNext && onNext) onNext();
      else if (key >= '0' && key <= '9') seekTo((duration || video.duration || 0) * (Number(key) / 10));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [minimized, togglePlay, bumpSeek, toggleFullscreen, onToggleTheater, onMinimize, video.subtitles, video.duration, hasNext, onNext, seekTo, duration]);

  const scheduleHideControls = () => {
    setShowControls(true);
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
    if (isPlaying && settingsTab === 'none') {
      hideControlsTimer.current = window.setTimeout(() => setShowControls(false), 2600);
    }
  };

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || !duration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const handleScrubHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || !duration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverX(e.clientX - rect.left);
    setHoverTime(ratio * duration);
  };

  const activeChapter = useMemo(() => {
    if (!video.chapters.length) return null;
    return video.chapters.find((c) => currentTime >= c.start_time && currentTime < c.end_time) || null;
  }, [video.chapters, currentTime]);

  const hoverChapter = useMemo(() => {
    if (hoverTime === null || !video.chapters.length) return null;
    return video.chapters.find((c) => hoverTime >= c.start_time && hoverTime < c.end_time) || null;
  }, [video.chapters, hoverTime]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const qualityBadge = selectedQualityId === 'auto' ? `Auto · ${currentQuality?.label || 'HD'}` : currentQuality?.label || 'HD';
  const liveEdgeLag = useMemo(() => {
    const media = videoRef.current;
    if (!isLiveHls || !media || media.seekable.length === 0) return Number.POSITIVE_INFINITY;
    return Math.max(0, media.seekable.end(media.seekable.length - 1) - media.currentTime);
  }, [isLiveHls, currentTime]);
  const goToLive = () => {
    const media = videoRef.current;
    if (!media || media.seekable.length === 0) return;
    seekTo(Math.max(0, media.seekable.end(media.seekable.length - 1) - 1));
  };

  return (
    <div
      className={
        minimized
          ? 'glass-popover fixed bottom-24 right-3 z-50 w-72 overflow-hidden rounded-[22px] shadow-2xl sm:w-[360px] md:bottom-4 md:right-4'
          : 'relative w-full'
      }
    >
      {(isAdaptive || isAudioOnly) && (
        <audio
          ref={audioRef}
          src={audioSrc}
          onLoadedMetadata={() => {
            if (audioRef.current) {
              audioRef.current.muted = muted;
              audioRef.current.volume = muted ? 0 : volume;
              audioRef.current.playbackRate = playbackRate;
            }
          }}
          onWaiting={() => {
            if (isAudioOnly || document.hidden) setIsBuffering(true);
          }}
          onPlaying={() => {
            setIsBuffering(false);
            setAudioBlocked(false);
            setIsPlaying(true);
          }}
          onPause={() => {
            if (isAdaptive && wantsPlayRef.current && videoRef.current && !videoRef.current.paused && !videoRef.current.ended) {
              void playAudioSafe(audioRef.current);
            }
          }}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
        />
      )}

      {!minimized && settings.ambientMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-6 -z-10 rounded-3xl blur-3xl transition-colors duration-700"
          style={{ background: `radial-gradient(circle at 50% 45%, ${ambientColor}, transparent 72%)` }}
        />
      )}

      {/* Video Canvas (visible in BOTH Full Stage AND Floating Mini-Player!) */}
      <div
        ref={containerRef}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => {
          setHoverTime(null);
          if (isPlaying && settingsTab === 'none') setShowControls(false);
        }}
        className={`relative w-full overflow-hidden bg-black select-none ${
          minimized
            ? 'aspect-video'
            : theaterMode
            ? 'aspect-[21/9] max-h-[78vh] rounded-none'
            : 'aspect-video rounded-2xl border border-white/10'
        }`}
      >
        <video
          ref={videoRef}
          src={videoSrc || undefined}
          poster={video.thumbnail}
          playsInline
          onClick={() => {
            if (minimized) onExpandFromMini();
            else {
              setSettingsTab('none');
              togglePlay();
            }
          }}
          onDoubleClick={(e) => {
            if (minimized) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const isLeft = e.clientX - rect.left < rect.width / 2;
            bumpSeek(isLeft ? -10 : 10);
          }}
          onWaiting={handleVideoWaiting}
          onPlaying={handleVideoPlaying}
          onPause={() => {
            if (!isAdaptive && document.hidden && settings.backgroundPlay && wantsPlayRef.current) {
              videoRef.current?.play().catch(() => {});
              return;
            }
            if (!isAdaptive) setIsPlaying(false);
          }}
          onTimeUpdate={handleTimeUpdate}
          onEnded={!isAdaptive && !isAudioOnly ? handleEnded : undefined}
          className={`h-full w-full object-contain ${minimized ? 'cursor-pointer' : ''} ${isAudioOnly ? 'opacity-15 blur-sm' : ''}`}
        />

        {audioBlocked && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMuted(false);
              if (audioRef.current && videoRef.current && isAdaptive) {
                audioRef.current.currentTime = videoRef.current.currentTime;
              }
              void playAudioSafe(audioRef.current);
            }}
            className="m3-tonal-pill absolute left-4 top-4 z-30 inline-flex items-center gap-2 rounded-full bg-[var(--accent-lilac)] px-4 py-2 text-xs font-bold text-[var(--accent-lilac-ink)] shadow-xl"
          >
            <Volume2 className="h-4 w-4" />
            <span>Tap to enable sound</span>
          </button>
        )}

        {isAudioOnly && !minimized && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-black/60 backdrop-blur-md">
              <Headphones className="h-8 w-8 text-[var(--accent-lilac)]" />
            </div>
            <p className="text-sm font-medium text-white/90">Audio-only mode active</p>
          </div>
        )}

        {isBuffering && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
            <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent-lilac)]" />
          </div>
        )}

        <AnimatePresence>
          {seekRipple && !minimized && (
            <motion.div
              key={seekRipple.seq}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-1 rounded-full bg-black/65 px-5 py-4 text-white backdrop-blur-sm ${
                seekRipple.dir === 'back' ? 'left-12' : 'right-12'
              }`}
            >
              {seekRipple.dir === 'back' ? <Rewind className="h-6 w-6" /> : <FastForward className="h-6 w-6" />}
              <span className="font-mono-num text-xs font-semibold">
                {seekRipple.dir === 'back' ? '-10s' : '+10s'}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {activeCueText && !minimized && (
          <div className="pointer-events-none absolute bottom-16 left-1/2 z-20 max-w-[85%] -translate-x-1/2 rounded-lg bg-black/80 px-3.5 py-1.5 text-center text-sm font-medium leading-snug text-white shadow-lg sm:text-base">
            {activeCueText}
          </div>
        )}

        <AnimatePresence>
          {skippedNotice && !minimized && (
            <motion.div
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              className="absolute right-4 top-4 z-30 flex items-center gap-3 rounded-xl border border-white/15 bg-black/85 px-3.5 py-2 text-xs text-white backdrop-blur-md"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              <span>Skipped {skippedNotice.category}</span>
              <button
                type="button"
                onClick={() => {
                  seekTo(skippedNotice.returnTo);
                  setSkippedNotice(null);
                }}
                className="rounded bg-white/15 px-2 py-0.5 font-semibold hover:bg-white/25"
              >
                Un-skip
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {showStats && !minimized && (
          <div className="font-mono-num absolute left-4 top-4 z-30 w-72 rounded-xl border border-white/15 bg-black/85 p-3 text-[11px] leading-relaxed text-white/90 backdrop-blur-md">
            <div className="mb-1.5 flex items-center justify-between font-sans text-xs font-semibold">
              <span>Stats for nerds</span>
              <button type="button" onClick={() => setShowStats(false)} className="text-white/60 hover:text-white">
                Close
              </button>
            </div>
            <div>Video ID: {video.id}</div>
            <div>Stream: {qualityBadge} ({currentQuality?.mode})</div>
            <div>Video codec: {currentQuality?.video?.vcodec || 'none'}</div>
            <div>Audio codec: {currentQuality?.audio?.acodec || currentQuality?.video?.acodec || 'none'}</div>
            <div>Position: {formatTimecode(currentTime)} / {formatTimecode(duration)}</div>
            <div>Buffer ahead: {Math.max(0, bufferedEnd - currentTime).toFixed(1)}s</div>
          </div>
        )}

        {endedCountdown !== null && !minimized && hasNext && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/82 p-4 text-white backdrop-blur-md">
            <div className="glass-popover flex max-w-md flex-col items-center gap-4 rounded-3xl p-6 text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/70">
                Up next in <span className="font-mono-num text-[var(--accent-lilac)]">{endedCountdown}s</span>
              </p>
              {nextVideo && (
                <div className="flex w-full items-center gap-3.5 text-left">
                  <div className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-xl bg-black">
                    <img src={nextVideo.thumbnail} alt={nextVideo.title} className="h-full w-full object-cover" />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                      <svg className="h-10 w-10 -rotate-90" viewBox="0 0 36 36">
                        <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
                        <circle
                          cx="18"
                          cy="18"
                          r="15"
                          fill="none"
                          stroke="var(--accent-lilac)"
                          strokeWidth="3"
                          strokeDasharray="94.2"
                          strokeDashoffset={94.2 * (endedCountdown / 4)}
                          className="transition-all duration-1000 ease-linear"
                        />
                      </svg>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-bold leading-snug">{nextVideo.title}</p>
                    <p className="mt-1 truncate text-xs text-white/70">{nextVideo.channelName}</p>
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setEndedCountdown(null);
                    onNext?.();
                  }}
                  className="rounded-full bg-[var(--accent-lilac)] px-5 py-2 text-xs font-bold text-[var(--accent-lilac-ink)]"
                >
                  Play now
                </button>
                <button
                  type="button"
                  onClick={() => setEndedCountdown(null)}
                  className="rounded-full bg-white/15 px-4 py-2 text-xs font-medium text-white hover:bg-white/25"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating Mini-Player Top-Right Quick Overlay */}
        {minimized && (
          <div className="absolute right-2 top-2 z-20 flex items-center gap-1">
            <button
              type="button"
              onClick={onExpandFromMini}
              title="Expand to Watch View"
              className="rounded-lg bg-black/70 p-1.5 text-white backdrop-blur-md hover:bg-[var(--accent-lilac)] hover:text-[var(--accent-lilac-ink)]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onCloseMini}
              title="Close mini player"
              className="rounded-lg bg-black/70 p-1.5 text-white backdrop-blur-md hover:bg-red-500"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Full Stage Controls */}
        {!minimized && (
          <div
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3 pb-2.5 pt-10 transition-opacity duration-200 ${
              showControls || !isPlaying || settingsTab !== 'none' ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            {!isLiveHls && (
              <div
                ref={progressBarRef}
                onClick={handleScrub}
                onMouseMove={handleScrubHover}
                onMouseLeave={() => setHoverTime(null)}
                className="group/bar relative mb-2.5 flex h-4 cursor-pointer items-center"
              >
              {hoverTime !== null && (
                <div
                  className="pointer-events-none absolute -top-9 -translate-x-1/2 whitespace-nowrap rounded-lg bg-black/90 px-2 py-1 text-xs text-white shadow-lg"
                  style={{ left: hoverX }}
                >
                  {hoverChapter ? <span className="mr-1.5 font-medium">{hoverChapter.title}</span> : null}
                  <span className="font-mono-num">{formatTimecode(hoverTime)}</span>
                </div>
              )}

              <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover/bar:h-1.5">
                <div className="absolute inset-y-0 left-0 bg-white/35" style={{ width: `${bufferedPct}%` }} />
                {duration > 0 &&
                  settings.sponsorBlock &&
                  video.sponsorSegments.map((seg) => (
                    <div
                      key={seg.UUID}
                      className="absolute inset-y-0 z-10 bg-emerald-400/80"
                      style={{
                        left: `${(seg.segment[0] / duration) * 100}%`,
                        width: `${Math.max(0.5, ((seg.segment[1] - seg.segment[0]) / duration) * 100)}%`,
                      }}
                    />
                  ))}
                {duration > 0 &&
                  video.chapters.map((ch, idx) =>
                    idx > 0 ? (
                      <div
                        key={ch.start_time}
                        className="absolute inset-y-0 z-10 w-0.5 bg-black/80"
                        style={{ left: `${(ch.start_time / duration) * 100}%` }}
                      />
                    ) : null
                  )}
                <div className="absolute inset-y-0 left-0 bg-[var(--accent-lilac)]" style={{ width: `${progressPct}%` }} />
              </div>

              <div
                className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-[var(--accent-lilac)] opacity-0 shadow transition-opacity group-hover/bar:opacity-100"
                style={{ left: `${progressPct}%` }}
              />
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-white">
              <div className="flex items-center gap-1 sm:gap-2">
                <button type="button" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} className="rounded-lg p-1.5 hover:bg-white/15">
                  {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                </button>
                {hasNext && onNext && (
                  <button type="button" onClick={onNext} aria-label="Play next" className="rounded-lg p-1.5 hover:bg-white/15">
                    <SkipForward className="h-5 w-5" />
                  </button>
                )}
                <div className="group/vol flex items-center gap-1">
                  <button type="button" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute' : 'Mute'} className="rounded-lg p-1.5 hover:bg-white/15">
                    {muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      setMuted(false);
                      setVolume(Number(e.target.value));
                    }}
                    aria-label="Volume"
                    className="hidden w-16 accent-[var(--accent-lilac)] sm:block"
                  />
                </div>
                {isLiveHls ? (
                  <div className="ml-1 flex items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-red-400">
                      <span className="h-2 w-2 rounded-full bg-red-500 motion-safe:animate-pulse" />
                      LIVE
                    </span>
                    {Number.isFinite(liveEdgeLag) && liveEdgeLag > 5 && (
                      <button type="button" onClick={goToLive} className="text-white/75 hover:text-white">
                        Go live · {formatTimecode(liveEdgeLag)} behind
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="font-mono-num ml-1 text-xs text-white/90">
                    {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </span>
                )}
                {activeChapter && (
                  <span className="hidden max-w-[200px] truncate text-xs text-white/75 md:inline">{activeChapter.title}</span>
                )}
              </div>

              <div className="relative flex items-center gap-1">
                {video.subtitles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveSubLang((curr) => (curr === 'off' ? video.subtitles[0].lang : 'off'))}
                    aria-label="Toggle captions"
                    className={`rounded-lg p-1.5 hover:bg-white/15 ${activeSubLang !== 'off' ? 'text-[var(--accent-lilac)]' : ''}`}
                  >
                    <Captions className="h-5 w-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLoop((l) => !l)}
                  aria-label="Loop video"
                  className={`hidden rounded-lg p-1.5 hover:bg-white/15 sm:block ${loop ? 'text-[var(--accent-lilac)]' : ''}`}
                >
                  <Repeat className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab((t) => (t === 'none' ? 'main' : 'none'))}
                  aria-label="Player settings"
                  className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-white/15"
                >
                  <Settings className="h-4 w-4" />
                  <span className="hidden sm:inline">{selectedQualityId === 'auto' ? 'Auto' : currentQuality?.label}</span>
                </button>
                <button type="button" onClick={onMinimize} aria-label="Mini player" title="Mini player (I)" className="rounded-lg p-1.5 hover:bg-white/15">
                  <PictureInPicture2 className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={onToggleTheater}
                  aria-label="Theater mode"
                  className={`hidden rounded-lg p-1.5 hover:bg-white/15 sm:block ${theaterMode ? 'text-[var(--accent-lilac)]' : ''}`}
                >
                  <RectangleHorizontal className="h-5 w-5" />
                </button>
                <button type="button" onClick={toggleFullscreen} aria-label="Fullscreen" className="rounded-lg p-1.5 hover:bg-white/15">
                  {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
                </button>

                {settingsTab !== 'none' && (
                  <div className="glass-popover absolute bottom-11 right-0 z-40 w-64 rounded-2xl p-1.5 text-sm text-white">
                    {settingsTab === 'main' && (
                      <>
                        <button type="button" onClick={() => setSettingsTab('quality')} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                          <span>Quality</span>
                          <span className="text-xs text-white/75">{qualityBadge}</span>
                        </button>
                        <button type="button" onClick={() => setSettingsTab('speed')} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                          <span>Speed</span>
                          <span className="font-mono-num text-xs text-white/75">{playbackRate}x</span>
                        </button>
                        {video.subtitles.length > 0 && (
                          <button type="button" onClick={() => setSettingsTab('captions')} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                            <span>Subtitles</span>
                            <span className="text-xs text-white/75">{activeSubLang === 'off' ? 'Off' : activeSubLang}</span>
                          </button>
                        )}
                        <button type="button" onClick={() => onUpdateSettings({ ambientMode: !settings.ambientMode })} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                          <span>Ambient glow</span>
                          <span className="text-xs text-white/75">{settings.ambientMode ? 'On' : 'Off'}</span>
                        </button>
                        <button type="button" onClick={() => onUpdateSettings({ sponsorBlock: !settings.sponsorBlock })} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                          <span>SponsorBlock</span>
                          <span className="text-xs text-white/75">{settings.sponsorBlock ? 'On' : 'Off'}</span>
                        </button>
                        <button type="button" onClick={() => { setShowStats((s) => !s); setSettingsTab('none'); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 hover:bg-white/10">
                          <Activity className="h-4 w-4" />
                          <span>Stats for nerds</span>
                        </button>
                      </>
                    )}

                    {settingsTab === 'quality' && (
                      <div className="max-h-60 overflow-y-auto">
                        <button type="button" onClick={() => setSettingsTab('main')} className="mb-1 w-full border-b border-white/10 px-3 py-1.5 text-left text-xs font-semibold text-white/70">
                          Back to settings
                        </button>
                        <button type="button" onClick={() => switchQuality('auto')} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-white/10">
                          <span>Auto ({currentQuality?.label || 'Adaptive'})</span>
                          {selectedQualityId === 'auto' && <Check className="h-4 w-4 text-[var(--accent-lilac)]" />}
                        </button>
                        {manualOptions.map((opt) => (
                          <button key={opt.id} type="button" onClick={() => switchQuality(opt.id)} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-white/10">
                            <span>{opt.label}</span>
                            {selectedQualityId === opt.id && <Check className="h-4 w-4 text-[var(--accent-lilac)]" />}
                          </button>
                        ))}
                      </div>
                    )}

                    {settingsTab === 'speed' && (
                      <div className="max-h-60 overflow-y-auto">
                        <button type="button" onClick={() => setSettingsTab('main')} className="mb-1 w-full border-b border-white/10 px-3 py-1.5 text-left text-xs font-semibold text-white/70">
                          Back to settings
                        </button>
                        {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                          <button key={r} type="button" onClick={() => { setPlaybackRate(r); setSettingsTab('none'); }} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-white/10">
                            <span className="font-mono-num">{r === 1 ? 'Normal (1x)' : `${r}x`}</span>
                            {playbackRate === r && <Check className="h-4 w-4 text-[var(--accent-lilac)]" />}
                          </button>
                        ))}
                      </div>
                    )}

                    {settingsTab === 'captions' && (
                      <div className="max-h-60 overflow-y-auto">
                        <button type="button" onClick={() => setSettingsTab('main')} className="mb-1 w-full border-b border-white/10 px-3 py-1.5 text-left text-xs font-semibold text-white/70">
                          Back to settings
                        </button>
                        <button type="button" onClick={() => { setActiveSubLang('off'); setSettingsTab('none'); }} className="flex w-full items-center justify-between rounded-xl px-3 py-2 hover:bg-white/10">
                          <span>Off</span>
                          {activeSubLang === 'off' && <Check className="h-4 w-4 text-[var(--accent-lilac)]" />}
                        </button>
                        {video.subtitles.map((sub) => (
                          <button key={sub.lang} type="button" onClick={() => { setActiveSubLang(sub.lang); setSettingsTab('none'); }} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-white/10">
                            <span className="truncate">{sub.label}</span>
                            {activeSubLang === sub.lang && <Check className="h-4 w-4 text-[var(--accent-lilac)]" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating Mini-Player Footer Controls (NO full-width bar!) */}
      {minimized && (
        <div className="p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={onExpandFromMini}
                className="line-clamp-1 text-left text-xs font-semibold text-[var(--ink-primary)] hover:text-[var(--accent-lilac)]"
              >
                {video.title}
              </button>
              <p className="truncate text-[11px] text-[var(--ink-secondary)]">{video.channelName}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]"
              >
                {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
              </button>
              {hasNext && onNext && (
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Play next"
                  className="rounded-full p-1.5 text-[var(--ink-primary)] hover:bg-white/10"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
          {!isLiveHls && (
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div className="h-full bg-[var(--accent-lilac)]" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
