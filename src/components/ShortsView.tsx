import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronUp,
  ChevronDown,
  ThumbsUp,
  ThumbsDown,
  MessageSquare,
  Volume2,
  VolumeX,
  Play,
  Pause,
  ExternalLink,
  X,
  Send,
  RefreshCw,
} from 'lucide-react';
import type { CommentItem, VideoDetails, VideoItem } from '../types';
import { api, proxyStreamUrl } from '../lib/api';
import { formatCompactNumber, getInitialsColor } from '../lib/format';

interface ShortsViewProps {
  shorts: VideoItem[];
  loading?: boolean;
  onRefresh?: () => void;
  initialShortId?: string;
  onChannel: (ref: string, name: string) => void;
  onOpenWatch: (video: VideoItem) => void;
  onRefreshUserCollections: () => void;
}

export const ShortsView: React.FC<ShortsViewProps> = ({
  shorts,
  loading = false,
  onRefresh,
  initialShortId,
  onChannel,
  onOpenWatch,
  onRefreshUserCollections,
}) => {
  const [index, setIndex] = useState(() => {
    if (!initialShortId) return 0;
    const found = shorts.findIndex((s) => s.id === initialShortId);
    return found >= 0 ? found : 0;
  });

  const [details, setDetails] = useState<VideoDetails | null>(null);
  const [loadingStream, setLoadingStream] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [likeStatus, setLikeStatus] = useState<'like' | 'dislike' | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const currentItem = shorts[index];

  useEffect(() => {
    if (!currentItem) return;
    let cancelled = false;
    setLoadingStream(true);
    setDetails(null);
    setComments([]);

    api
      .getVideo(currentItem.id)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        setLikeStatus(d.userState.likeStatus);
        setSubscribed(d.userState.subscribed);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingStream(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentItem?.id]);

  useEffect(() => {
    if (!commentsOpen || !currentItem) return;
    api.getComments(currentItem.id).then((r) => setComments(r.comments)).catch(() => {});
  }, [commentsOpen, currentItem?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        setIndex((i) => Math.min(shorts.length - 1, i + 1));
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'm') {
        setMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shorts.length]);

  const muxed = details?.muxedFormats[0];
  const adaptiveVideo =
    details?.videoFormats.find((f) => f.height <= 720 && f.vcodec.startsWith('avc1')) ||
    details?.videoFormats.find((f) => f.height <= 720) ||
    details?.videoFormats[0];
  const adaptiveAudio = details?.audioFormats[0];

  const isAdaptive = !muxed && Boolean(adaptiveVideo && adaptiveAudio);
  const streamUrl = muxed?.url ? proxyStreamUrl(muxed.url) : adaptiveVideo?.url ? proxyStreamUrl(adaptiveVideo.url) : '';
  const audioUrl = isAdaptive && adaptiveAudio?.url ? proxyStreamUrl(adaptiveAudio.url) : '';

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !streamUrl) return;
    setAudioBlocked(false);

    let started = false;
    const tryPlayAudio = async () => {
      if (!a) return;
      a.muted = muted;
      a.volume = muted ? 0 : 0.9;
      try {
        await a.play();
        setAudioBlocked(false);
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') setAudioBlocked(true);
      }
    };

    const tryStart = () => {
      if (started) return;
      if (isAdaptive) {
        if (!a || v.readyState < 2 || a.readyState < 2) return;
        started = true;
        a.currentTime = v.currentTime;
        void v.play().catch(() => {});
        void tryPlayAudio();
        setPlaying(true);
      } else if (v.readyState >= 2) {
        started = true;
        v.play().then(() => setPlaying(true)).catch(() => {});
      }
    };

    v.addEventListener('canplay', tryStart);
    a?.addEventListener('canplay', tryStart);
    tryStart();
    return () => {
      v.removeEventListener('canplay', tryStart);
      a?.removeEventListener('canplay', tryStart);
    };
  }, [streamUrl, audioUrl, isAdaptive]);

  useEffect(() => {
    if (!audioBlocked) return;
    const unlock = () => {
      const a = audioRef.current;
      if (!a) return;
      a.muted = false;
      a.volume = 0.9;
      a.play().then(() => setAudioBlocked(false)).catch(() => {});
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [audioBlocked]);

  if (loading && shorts.length === 0) {
    return (
      <div className="flex h-[calc(100vh-80px)] items-center justify-center p-4">
        <div className="glass-panel flex aspect-[9/16] h-full max-h-[780px] flex-col items-center justify-center gap-3 rounded-3xl">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent-lilac)]" />
          <p className="text-xs font-medium text-[var(--ink-secondary)]">Loading Shorts...</p>
        </div>
      </div>
    );
  }

  if (!currentItem) {
    return (
      <div className="flex h-[75vh] flex-col items-center justify-center gap-3 text-sm text-[var(--ink-secondary)]">
        <p>Could not load Shorts right now.</p>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="glass-pill inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[var(--ink-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  const togglePlay = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      if (isAdaptive && a) {
        a.currentTime = v.currentTime;
        a.play().catch(() => {});
      }
      setPlaying(true);
    } else {
      v.pause();
      if (isAdaptive && a) a.pause();
      setPlaying(false);
    }
  };

  const handleLike = async (target: 'like' | 'dislike') => {
    const next = likeStatus === target ? null : target;
    setLikeStatus(next);
    await api.setLikeStatus({
      id: currentItem.id,
      status: next,
      title: currentItem.title,
      channelId: currentItem.channelId,
      channelName: currentItem.channelName,
      thumbnail: currentItem.thumbnail,
      duration: currentItem.duration,
    });
    onRefreshUserCollections();
  };

  const handleSub = async () => {
    const chId = details?.channelId || currentItem.channelId;
    const chName = details?.channelName || currentItem.channelName;
    if (subscribed) {
      setSubscribed(false);
      await api.unsubscribe(chId);
    } else {
      setSubscribed(true);
      await api.subscribe({ channelId: chId, channelName: chName });
    }
    onRefreshUserCollections();
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    const res = await api.postComment(currentItem.id, commentText.trim());
    setComments((prev) => [res.comment, ...prev]);
    setCommentText('');
  };

  return (
    <div className="relative flex h-[calc(100vh-76px)] items-center justify-center gap-6 px-4 py-4">
      <div className="relative flex h-full max-h-[820px] items-end gap-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentItem.id}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            className="relative aspect-[9/16] h-full overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-black shadow-2xl"
          >
            {streamUrl ? (
              <video
                ref={videoRef}
                src={streamUrl}
                poster={currentItem.thumbnail}
                loop
                playsInline
                muted={isAdaptive ? true : muted}
                onClick={togglePlay}
                onTimeUpdate={() => {
                  const v = videoRef.current;
                  const a = audioRef.current;
                  if (isAdaptive && v && a && !v.paused && a.paused && a.readyState >= 2) {
                    a.currentTime = v.currentTime;
                    a.muted = muted;
                    a.play().then(() => setAudioBlocked(false)).catch(() => {});
                  } else if (isAdaptive && v && a && !a.paused && Math.abs(v.currentTime - a.currentTime) > 0.4) {
                    a.currentTime = v.currentTime;
                  }
                }}
                className="h-full w-full cursor-pointer object-cover"
              />
            ) : (
              <img
                src={currentItem.thumbnail}
                alt={currentItem.title}
                onError={(e) => {
                  e.currentTarget.src = `https://i.ytimg.com/vi/${currentItem.id}/hqdefault.jpg`;
                }}
                className="h-full w-full object-cover"
              />
            )}

            {isAdaptive && audioUrl && (
              <audio ref={audioRef} src={audioUrl} loop muted={muted} />
            )}

            {audioBlocked && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted(false);
                  if (audioRef.current && videoRef.current) {
                    audioRef.current.currentTime = videoRef.current.currentTime;
                    audioRef.current.muted = false;
                    audioRef.current.volume = 0.9;
                    audioRef.current.play().then(() => setAudioBlocked(false)).catch(() => {});
                  }
                }}
                className="absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-full bg-[var(--accent-lilac)] px-4 py-1.5 text-xs font-bold text-[var(--accent-lilac-ink)] shadow-lg"
              >
                Tap for sound
              </button>
            )}

            {loadingStream && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35">
                <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/25 border-t-[var(--accent-lilac)]" />
              </div>
            )}

            <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent p-3 text-white">
              <button
                type="button"
                onClick={togglePlay}
                className="rounded-full bg-black/45 p-2 backdrop-blur-sm hover:bg-black/70"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="rounded-full bg-black/45 p-2 backdrop-blur-sm hover:bg-black/70"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>

            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-4 text-white">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onChannel(details?.channelHandle || currentItem.channelId, details?.channelName || currentItem.channelName)
                  }
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                  style={{ backgroundColor: getInitialsColor(currentItem.channelName) }}
                >
                  {(details?.channelName || currentItem.channelName).charAt(0).toUpperCase()}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChannel(details?.channelHandle || currentItem.channelId, details?.channelName || currentItem.channelName)
                  }
                  className="truncate text-sm font-semibold hover:underline"
                >
                  {details?.channelName || currentItem.channelName}
                </button>
                <button
                  type="button"
                  onClick={handleSub}
                  className={`ml-1 rounded-full px-3 py-1 text-xs font-semibold ${
                    subscribed
                      ? 'bg-white/20 text-white'
                      : 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]'
                  }`}
                >
                  {subscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              </div>
              <p className="mt-2 line-clamp-2 text-sm font-medium leading-snug">{currentItem.title}</p>
            </div>
          </motion.div>
        </AnimatePresence>

        <div className="flex flex-col items-center gap-4 pb-2">
          <ActionCircle
            icon={<ThumbsUp className="h-5 w-5" />}
            label={details?.likeCount ? formatCompactNumber(details.likeCount) : 'Like'}
            active={likeStatus === 'like'}
            onClick={() => handleLike('like')}
          />
          <ActionCircle
            icon={<ThumbsDown className="h-5 w-5" />}
            label="Dislike"
            active={likeStatus === 'dislike'}
            onClick={() => handleLike('dislike')}
          />
          <ActionCircle
            icon={<MessageSquare className="h-5 w-5" />}
            label="Comments"
            active={commentsOpen}
            onClick={() => setCommentsOpen((o) => !o)}
          />
          <ActionCircle
            icon={<ExternalLink className="h-5 w-5" />}
            label="Watch"
            onClick={() => onOpenWatch(currentItem)}
          />
        </div>
      </div>

      <div className="hidden flex-col gap-2 sm:flex">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          aria-label="Previous Short"
          className="glass-pill flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-primary)] disabled:opacity-30"
        >
          <ChevronUp className="h-5 w-5" />
        </button>
        <div className="font-mono-num text-center text-xs text-[var(--ink-secondary)]">
          {index + 1}/{shorts.length}
        </div>
        <button
          type="button"
          disabled={index >= shorts.length - 1}
          onClick={() => setIndex((i) => Math.min(shorts.length - 1, i + 1))}
          aria-label="Next Short"
          className="glass-pill flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-primary)] disabled:opacity-30"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      <AnimatePresence>
        {commentsOpen && (
          <motion.div
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            className="glass-panel flex h-full max-h-[820px] w-80 flex-col rounded-2xl p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
              <h3 className="text-sm font-bold">Comments</h3>
              <button
                type="button"
                onClick={() => setCommentsOpen(false)}
                className="rounded-lg p-1 text-[var(--ink-secondary)] hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto pr-1">
              {comments.length === 0 ? (
                <p className="text-xs text-[var(--ink-secondary)]">Loading or no comments yet...</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="text-xs">
                    <span className="font-semibold text-[var(--ink-primary)]">{c.author}</span>
                    <span className="ml-2 text-[var(--ink-secondary)]">{c.timeText}</span>
                    <p className="mt-0.5 text-[var(--ink-primary)]/90">{c.text}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="mt-3 flex items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Add comment..."
                className="flex-1 rounded-xl bg-white/10 px-3 py-1.5 text-xs text-[var(--ink-primary)] outline-none"
              />
              <button type="submit" className="rounded-xl bg-[var(--accent-lilac)] p-1.5 text-[var(--accent-lilac-ink)]">
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ActionCircle: React.FC<{
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}> = ({ icon, label, active, onClick }) => (
  <button type="button" onClick={onClick} className="flex flex-col items-center gap-1">
    <div
      className={`flex h-11 w-11 items-center justify-center rounded-full border transition-colors ${
        active
          ? 'border-[var(--accent-lilac)] bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]'
          : 'glass-pill text-[var(--ink-primary)] hover:bg-white/15'
      }`}
    >
      {icon}
    </div>
    <span className="text-[11px] font-medium text-[var(--ink-secondary)]">{label}</span>
  </button>
);
