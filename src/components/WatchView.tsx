import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ThumbsUp,
  ThumbsDown,
  Share2,
  Bookmark,
  Download,
  Bell,
  BellOff,
  ListMusic,
  ChevronDown,
  ChevronUp,
  Pin,
  Heart,
  Trash2,
  Shuffle,
  Check,
  Clock,
  Send,
  Radio,
} from 'lucide-react';
import type { AppSettings, CommentItem, Playlist, VideoDetails, VideoItem } from '../types';
import { api } from '../lib/api';
import {
  formatCompactNumber,
  formatSubscribers,
  formatTimecode,
  formatUploadDate,
  formatViews,
  getInitialsColor,
} from '../lib/format';
import { VideoPlayer } from './VideoPlayer';
import { VideoCard } from './VideoCard';

interface WatchViewProps {
  video: VideoDetails;
  settings: AppSettings;
  playlists: Playlist[];
  queue: VideoItem[];
  theaterMode: boolean;
  minimized: boolean;
  onToggleTheater: () => void;
  onMinimize: () => void;
  onExpandFromMini: () => void;
  onCloseMini: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSelectVideo: (video: VideoItem) => void;
  onChannel: (ref: string, name: string) => void;
  onAddToQueue: (video: VideoItem) => void;
  onReplaceQueue: (videos: VideoItem[]) => void;
  onRemoveFromQueue: (videoId: string) => void;
  onClearQueue: () => void;
  onShuffleQueue: () => void;
  onOpenPlaylistModal: (video: VideoItem) => void;
  onDownload: (video: VideoItem, mode: 'video' | 'audio', quality: string) => void;
  onRefreshUserCollections: () => void;
}

export const WatchView: React.FC<WatchViewProps> = ({
  video,
  settings,
  queue,
  theaterMode,
  minimized,
  onToggleTheater,
  onMinimize,
  onExpandFromMini,
  onCloseMini,
  onUpdateSettings,
  onSelectVideo,
  onChannel,
  onAddToQueue,
  onReplaceQueue,
  onRemoveFromQueue,
  onClearQueue,
  onShuffleQueue,
  onOpenPlaylistModal,
  onDownload,
  onRefreshUserCollections,
}) => {
  const [likeStatus, setLikeStatus] = useState<'like' | 'dislike' | null>(video.userState.likeStatus);
  const [subscribed, setSubscribed] = useState(video.userState.subscribed);
  const [notify, setNotify] = useState(video.userState.notify);
  const [inWatchLater, setInWatchLater] = useState(video.userState.inWatchLater);

  const [descExpanded, setDescExpanded] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);
  const [currentProgress, setCurrentProgress] = useState(video.userState.resumeAt || 0);

  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentsCursor, setCommentsCursor] = useState<string | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const [commentInput, setCommentInput] = useState('');
  const [commentSort, setCommentSort] = useState<'top' | 'newest'>('top');
  const [loadingMix, setLoadingMix] = useState(false);

  const [shareOpen, setShareOpen] = useState(false);
  const [shareIncludeTime, setShareIncludeTime] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const commentsSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLikeStatus(video.userState.likeStatus);
    setSubscribed(video.userState.subscribed);
    setNotify(video.userState.notify);
    setInWatchLater(video.userState.inWatchLater);
    setDescExpanded(false);
    setComments([]);
    setCommentsCursor(null);
    setCommentsLoading(true);

    let cancelled = false;
    api
      .getComments(video.id, undefined, commentSort)
      .then((res) => {
        if (!cancelled) {
          setComments(res.comments);
          setCommentsCursor(res.nextCursor);
        }
      })
      .catch(() => {
        if (!cancelled) setComments([]);
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [video.id, commentSort]);

  const handleLoadMoreComments = async () => {
    if (!commentsCursor || loadingMoreComments) return;
    setLoadingMoreComments(true);
    try {
      const res = await api.getComments(video.id, commentsCursor, commentSort);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...res.comments.filter((c) => !seen.has(c.id))];
      });
      setCommentsCursor(res.nextCursor);
    } finally {
      setLoadingMoreComments(false);
    }
  };

  // Auto-load more comments when scrolling near bottom (no manual click needed)
  useEffect(() => {
    const el = commentsSentinelRef.current;
    if (!el || !commentsCursor) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) handleLoadMoreComments();
      },
      { rootMargin: '250px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [commentsCursor, loadingMoreComments]);

  const handleStartMix = async () => {
    setLoadingMix(true);
    try {
      const res = await api.getVideoMix(video.id);
      if (res.items.length > 0) {
        onReplaceQueue(res.items);
      }
    } finally {
      setLoadingMix(false);
    }
  };

  const jumpToTime = (seconds: number) => {
    setSeekRequest({ time: seconds, seq: Date.now() });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleLike = async (target: 'like' | 'dislike') => {
    const next = likeStatus === target ? null : target;
    setLikeStatus(next);
    await api.setLikeStatus({
      id: video.id,
      status: next,
      title: video.title,
      channelId: video.channelId,
      channelName: video.channelName,
      thumbnail: video.thumbnail,
      duration: video.duration,
    });
    onRefreshUserCollections();
  };

  const handleToggleSubscribe = async () => {
    if (subscribed) {
      setSubscribed(false);
      await api.unsubscribe(video.channelId);
    } else {
      setSubscribed(true);
      setNotify(true);
      await api.subscribe({
        channelId: video.channelId,
        channelName: video.channelName,
        channelHandle: video.channelHandle,
        channelAvatar: video.channelAvatar,
        subscriberCount: video.subscriberCount,
      });
    }
    onRefreshUserCollections();
  };

  const handleToggleNotify = async () => {
    const next = !notify;
    setNotify(next);
    await api.toggleNotify(video.channelId, next);
  };

  const handleToggleWatchLater = async () => {
    if (inWatchLater) {
      setInWatchLater(false);
      await api.removeFromPlaylist('watch-later', video.id);
    } else {
      setInWatchLater(true);
      await api.addToPlaylist('watch-later', video);
    }
    onRefreshUserCollections();
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentInput.trim()) return;
    const res = await api.postComment(video.id, commentInput.trim());
    setComments((prev) => [res.comment, ...prev]);
    setCommentInput('');
  };

  const nextVideo = queue[0] || video.related[0];
  const handlePlayNext = () => {
    if (queue.length > 0) {
      const [first] = queue;
      onRemoveFromQueue(first.id);
      onSelectVideo(first);
    } else if (video.related[0]) {
      onSelectVideo(video.related[0]);
    }
  };

  // Render text with clickable timestamps like 01:23 or 1:04:10
  const renderWithTimestamps = (text: string) => {
    const regex = /\b(\d{1,2}:)?\d{1,2}:\d{2}\b/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(text.slice(lastIndex, match.index));
      }
      const ts = match[0];
      const segs = ts.split(':').map(Number);
      const secs = segs.length === 3 ? segs[0] * 3600 + segs[1] * 60 + segs[2] : segs[0] * 60 + segs[1];
      parts.push(
        <button
          key={`${match.index}-${ts}`}
          type="button"
          onClick={() => jumpToTime(secs)}
          className="font-mono-num font-medium text-[#5ea1ff] hover:underline"
        >
          {ts}
        </button>
      );
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) parts.push(text.slice(lastIndex));
    return parts;
  };

  const sortedComments =
    commentSort === 'newest'
      ? [...comments].sort((a, b) => (a.isLocal ? -1 : b.isLocal ? 1 : 0))
      : comments;

  const shareUrl = `https://www.youtube.com/watch?v=${video.id}${
    shareIncludeTime && currentProgress > 0 ? `&t=${Math.floor(currentProgress)}s` : ''
  }`;

  const avatarBg = getInitialsColor(video.channelName);

  return (
    <div className={minimized ? '' : 'mx-auto w-full max-w-[1680px] px-3 py-4 sm:px-6'}>
      {/* Theater Stage (Full-width above columns when theaterMode is active) */}
      {theaterMode && !minimized && (
        <div className="-mx-3 mb-5 bg-black sm:-mx-6">
          <VideoPlayer
            video={video}
            settings={settings}
            seekRequest={seekRequest}
            hasNext={Boolean(nextVideo)}
            nextVideo={nextVideo}
            onNext={handlePlayNext}
            onProgress={(sec, dur) => {
              setCurrentProgress(sec);
              api.recordHistory({
                id: video.id,
                title: video.title,
                channelId: video.channelId,
                channelName: video.channelName,
                thumbnail: video.thumbnail,
                duration: dur,
                progressSeconds: sec,
                isShort: video.isShort,
              });
            }}
            theaterMode={theaterMode}
            onToggleTheater={onToggleTheater}
            minimized={minimized}
            onMinimize={onMinimize}
            onExpandFromMini={onExpandFromMini}
            onCloseMini={onCloseMini}
            onUpdateSettings={onUpdateSettings}
            liked={likeStatus === 'like'}
            onToggleLike={() => handleToggleLike('like')}
            onToggleShuffle={onShuffleQueue}
          />
        </div>
      )}

      <div className={minimized ? '' : 'grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px] xl:grid-cols-[1fr_410px]'}>
        {/* Left Primary Column */}
        <div className={minimized ? '' : 'min-w-0'}>
          {/* Standard Stage OR Persistent Mini-Player */}
          {(!theaterMode || minimized) && (
            <VideoPlayer
              video={video}
              settings={settings}
              seekRequest={seekRequest}
              hasNext={Boolean(nextVideo)}
              nextVideo={nextVideo}
              onNext={handlePlayNext}
              onProgress={(sec, dur) => {
                setCurrentProgress(sec);
                api.recordHistory({
                  id: video.id,
                  title: video.title,
                  channelId: video.channelId,
                  channelName: video.channelName,
                  thumbnail: video.thumbnail,
                  duration: dur,
                  progressSeconds: sec,
                  isShort: video.isShort,
                });
              }}
              theaterMode={theaterMode}
              onToggleTheater={onToggleTheater}
              minimized={minimized}
              onMinimize={onMinimize}
              onExpandFromMini={onExpandFromMini}
              onCloseMini={onCloseMini}
              onUpdateSettings={onUpdateSettings}
              liked={likeStatus === 'like'}
              onToggleLike={() => handleToggleLike('like')}
              onToggleShuffle={onShuffleQueue}
            />
          )}

          {!minimized && (
            <>
              {/* Title */}
              <h1 className="mt-4 text-lg font-bold leading-snug tracking-[-0.02em] text-[var(--ink-primary)] sm:text-xl">
                {video.title}
              </h1>

              {/* Channel & Actions Bar */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onChannel(video.channelHandle || video.channelId, video.channelName)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                    style={{ backgroundColor: avatarBg }}
                  >
                    {video.channelAvatar ? (
                      <img src={video.channelAvatar} alt={video.channelName} className="h-full w-full rounded-full object-cover" />
                    ) : (
                      video.channelName.charAt(0).toUpperCase()
                    )}
                  </button>
                  <div>
                    <button
                      type="button"
                      onClick={() => onChannel(video.channelHandle || video.channelId, video.channelName)}
                      className="block text-[15px] font-semibold text-[var(--ink-primary)] hover:text-[var(--signal-crimson)]"
                    >
                      {video.channelName}
                    </button>
                    {video.subscriberCount ? (
                      <span className="text-xs text-[var(--ink-secondary)]">
                        {formatSubscribers(video.subscriberCount)}
                      </span>
                    ) : null}
                  </div>

                  <div className="ml-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleSubscribe}
                      className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
                        subscribed
                          ? 'border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:bg-[var(--border-hairline)]'
                          : 'bg-[var(--signal-crimson)] text-white hover:opacity-90'
                      }`}
                    >
                      {subscribed ? 'Subscribed' : 'Subscribe'}
                    </button>
                    {subscribed && (
                      <button
                        type="button"
                        onClick={handleToggleNotify}
                        title={notify ? 'Notifications on' : 'Notifications off'}
                        className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 text-[var(--ink-primary)] hover:bg-[var(--border-hairline)]"
                      >
                        {notify ? <Bell className="h-4 w-4 text-[var(--signal-crimson)]" /> : <BellOff className="h-4 w-4" />}
                      </button>
                    )}
                  </div>
                </div>

                {/* Action Pills (horizontally swipeable on mobile, wrapped on desktop) */}
                <div className="flex w-full items-center gap-2 overflow-x-auto pb-1 no-scrollbar sm:w-auto sm:flex-wrap sm:pb-0 [&_button]:shrink-0 [&>div]:shrink-0">
                  {/* Like / Dislike Pill */}
                  <div className="glass-pill flex items-center overflow-hidden rounded-full">
                    <button
                      type="button"
                      onClick={() => handleToggleLike('like')}
                      className={`flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)] ${
                        likeStatus === 'like' ? 'text-[var(--signal-crimson)]' : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      <ThumbsUp className="h-4 w-4" />
                      <span className="font-mono-num text-xs">
                        {video.likeCount
                          ? formatCompactNumber(video.likeCount + (likeStatus === 'like' ? 1 : 0))
                          : 'Like'}
                      </span>
                    </button>
                    <div className="h-5 w-px bg-[var(--border-hairline)]" />
                    <button
                      type="button"
                      onClick={() => handleToggleLike('dislike')}
                      aria-label="Dislike"
                      className={`px-3 py-2 transition-colors hover:bg-[var(--bg-elevated)] ${
                        likeStatus === 'dislike' ? 'text-[var(--signal-crimson)]' : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      <ThumbsDown className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Watch Later */}
                  <button
                    type="button"
                    onClick={handleToggleWatchLater}
                    className={`flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] px-3.5 py-2 text-sm font-medium transition-colors ${
                      inWatchLater
                        ? 'bg-[var(--bg-elevated)] text-[var(--signal-crimson)]'
                        : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    {inWatchLater ? <Check className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                    <span>{inWatchLater ? 'Saved' : 'Watch later'}</span>
                  </button>

                  {/* Save to Playlist */}
                  <button
                    type="button"
                    onClick={() => onOpenPlaylistModal(video)}
                    className="flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <Bookmark className="h-4 w-4" />
                    <span>Save</span>
                  </button>

                  {/* Share */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShareOpen((o) => !o)}
                      className="flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <Share2 className="h-4 w-4" />
                      <span>Share</span>
                    </button>
                    {shareOpen && (
                      <div className="glass-popover absolute right-0 top-11 z-40 w-80 rounded-2xl p-4">
                        <h3 className="text-sm font-semibold">Share video</h3>
                        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                          <input
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="font-mono-num w-full bg-transparent text-xs text-[var(--ink-primary)] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(shareUrl);
                              setCopiedShare(true);
                              setTimeout(() => setCopiedShare(false), 1500);
                            }}
                            className="shrink-0 rounded-md bg-[var(--signal-crimson)] px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            {copiedShare ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-secondary)]">
                          <input
                            type="checkbox"
                            checked={shareIncludeTime}
                            onChange={(e) => setShareIncludeTime(e.target.checked)}
                            className="accent-[var(--signal-crimson)]"
                          />
                          <span>Start at {formatTimecode(currentProgress)}</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Download */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setDownloadMenuOpen((o) => !o)}
                      className="flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <Download className="h-4 w-4" />
                      <span>Download</span>
                    </button>
                    {downloadMenuOpen && (
                      <div className="glass-popover absolute right-0 top-11 z-40 w-56 rounded-2xl p-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setDownloadMenuOpen(false);
                            onDownload(video, 'video', '1080');
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--bg-elevated)]"
                        >
                          <span>Video MP4</span>
                          <span className="font-mono-num text-xs text-[var(--ink-secondary)]">1080p</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDownloadMenuOpen(false);
                            onDownload(video, 'video', '720');
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--bg-elevated)]"
                        >
                          <span>Video MP4</span>
                          <span className="font-mono-num text-xs text-[var(--ink-secondary)]">720p</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDownloadMenuOpen(false);
                            onDownload(video, 'audio', '320');
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--bg-elevated)]"
                        >
                          <span>Audio MP3</span>
                          <span className="font-mono-num text-xs text-[var(--ink-secondary)]">320k</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Description Box */}
              <div className="glass-panel mt-4 rounded-2xl p-4">
                <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-[var(--ink-primary)]">
                  <span>{formatViews(video.viewCount)}</span>
                  {formatUploadDate(video.uploadDate) && (
                    <span className="text-[var(--ink-secondary)]">{formatUploadDate(video.uploadDate)}</span>
                  )}
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400">
                    Ad-free stream
                  </span>
                </div>

                <div
                  className={`mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink-primary)]/90 ${
                    descExpanded ? '' : 'line-clamp-3'
                  }`}
                >
                  {renderWithTimestamps(video.description || 'No description provided.')}
                </div>

                {video.tags.length > 0 && descExpanded && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {video.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-xs text-[var(--ink-secondary)]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDescExpanded((e) => !e)}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--ink-primary)] hover:text-[var(--signal-crimson)]"
                >
                  {descExpanded ? (
                    <>
                      <span>Show less</span>
                      <ChevronUp className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      <span>Show more</span>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </>
                  )}
                </button>
              </div>

              {/* Chapters Strip */}
              {video.chapters.length > 0 && (
                <div className="glass-panel mt-4 rounded-2xl p-4">
                  <h2 className="mb-2.5 text-sm font-semibold text-[var(--ink-primary)]">
                    Chapters ({video.chapters.length})
                  </h2>
                  <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {video.chapters.map((ch) => {
                      const active = currentProgress >= ch.start_time && currentProgress < ch.end_time;
                      return (
                        <button
                          key={ch.start_time}
                          type="button"
                          onClick={() => jumpToTime(ch.start_time)}
                          className={`shrink-0 rounded-lg border px-3 py-2 text-left transition-colors ${
                            active
                              ? 'border-[var(--signal-crimson)] bg-[var(--signal-crimson)]/15'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 hover:bg-[var(--bg-elevated)]'
                          }`}
                        >
                          <div className="font-mono-num text-xs text-[var(--signal-crimson)]">
                            {formatTimecode(ch.start_time)}
                          </div>
                          <div className="mt-0.5 max-w-[170px] truncate text-xs font-medium text-[var(--ink-primary)]">
                            {ch.title}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Comments Section */}
              <section className="mt-6">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-base font-bold text-[var(--ink-primary)]">
                    Comments {comments.length > 0 ? `(${comments.length})` : ''}
                  </h2>
                  <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCommentSort('top')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        commentSort === 'top' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      Top
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommentSort('newest')}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        commentSort === 'newest' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      Newest
                    </button>
                  </div>
                </div>

                {/* Add local note / comment */}
                <form onSubmit={handlePostComment} className="mb-6 flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--signal-crimson)] text-xs font-bold text-white">
                    Y
                  </div>
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    placeholder="Add a comment or timestamp note..."
                    className="flex-1 border-b border-[var(--border-hairline)] bg-transparent py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] focus:border-[var(--signal-crimson)] focus:outline-none"
                  />
                  {commentInput.trim() && (
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--signal-crimson)] px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Comment</span>
                    </button>
                  )}
                </form>

                {commentsLoading ? (
                  <div className="space-y-4">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="flex gap-3 animate-pulse">
                        <div className="h-9 w-9 rounded-full bg-[var(--bg-elevated)]" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3 w-36 rounded bg-[var(--bg-elevated)]" />
                          <div className="h-3 w-full rounded bg-[var(--bg-elevated)]" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : sortedComments.length === 0 ? (
                  <p className="text-sm text-[var(--ink-secondary)]">No comments loaded for this video.</p>
                ) : (
                  <div className="space-y-5">
                    {sortedComments.map((c) => (
                      <div key={c.id} className="flex gap-3">
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold text-white"
                          style={{ backgroundColor: getInitialsColor(c.author) }}
                        >
                          {c.authorThumbnail ? (
                            <img src={c.authorThumbnail} alt={c.author} className="h-full w-full object-cover" />
                          ) : (
                            c.author.replace('@', '').charAt(0).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                c.isOwner
                                  ? 'rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--ink-primary)]'
                                  : 'text-[var(--ink-primary)]'
                              }`}
                            >
                              {c.author}
                            </span>
                            <span className="text-[var(--ink-secondary)]">{c.timeText}</span>
                            {c.isPinned && (
                              <span className="inline-flex items-center gap-1 text-[var(--ink-secondary)]">
                                <Pin className="h-3 w-3" /> Pinned
                              </span>
                            )}
                            {c.isLocal && (
                              <span className="rounded bg-[var(--signal-crimson)]/15 px-1.5 py-0.5 text-[11px] font-medium text-[var(--signal-crimson)]">
                                Saved locally
                              </span>
                            )}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink-primary)]/95">
                            {renderWithTimestamps(c.text)}
                          </p>
                          <div className="mt-1.5 flex items-center gap-3 text-xs text-[var(--ink-secondary)]">
                            <span className="inline-flex items-center gap-1">
                              <ThumbsUp className="h-3.5 w-3.5" />
                              <span className="font-mono-num">{formatCompactNumber(c.likes)}</span>
                            </span>
                            {c.isHearted && (
                              <span className="inline-flex items-center gap-1 text-[var(--signal-crimson)]">
                                <Heart className="h-3.5 w-3.5 fill-current" /> Creator liked
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                    {commentsCursor && (
                      <div ref={commentsSentinelRef} className="py-3 text-center text-xs text-[var(--ink-secondary)]">
                        {loadingMoreComments ? 'Loading more comments...' : ''}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Right Rail: Play Queue + Up Next */}
        {!minimized && (
          <aside className="space-y-4">
            {/* Active Queue Box */}
            {queue.length > 0 && (
              <div className="glass-panel rounded-2xl p-3">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ListMusic className="h-4 w-4 text-[var(--signal-crimson)]" />
                    <h3 className="text-sm font-semibold">Queue ({queue.length})</h3>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={onShuffleQueue}
                      title="Shuffle queue"
                      className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onClearQueue}
                      title="Clear queue"
                      className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--signal-crimson)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {queue.map((qItem) => (
                    <div
                      key={qItem.id}
                      className="group flex items-center gap-2 rounded-lg p-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveFromQueue(qItem.id);
                          onSelectVideo(qItem);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <img src={qItem.thumbnail} alt={qItem.title} className="aspect-video w-20 shrink-0 rounded object-cover" />
                        <div className="min-w-0">
                          <p className="line-clamp-1 text-xs font-semibold text-[var(--ink-primary)]">{qItem.title}</p>
                          <p className="truncate text-[11px] text-[var(--ink-secondary)]">{qItem.channelName}</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFromQueue(qItem.id)}
                        aria-label="Remove from queue"
                        className="rounded p-1 text-[var(--ink-secondary)] opacity-0 hover:text-[var(--signal-crimson)] group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Up Next Header + Music Radio Mix */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Up next</h3>
                <button
                  type="button"
                  onClick={handleStartMix}
                  disabled={loadingMix}
                  title="Load YouTube Music / Radio Mix into Queue"
                  className="glass-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-primary)] hover:border-[var(--signal-crimson)]"
                >
                  <Radio className={`h-3 w-3 text-[var(--signal-crimson)] ${loadingMix ? 'animate-pulse' : ''}`} />
                  <span>{loadingMix ? 'Mixing...' : 'Radio Mix'}</span>
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-secondary)]">
                <span>Autoplay</span>
                <input
                  type="checkbox"
                  checked={settings.autoplay}
                  onChange={(e) => onUpdateSettings({ autoplay: e.target.checked })}
                  className="accent-[var(--signal-crimson)]"
                />
              </label>
            </div>

            <div className="space-y-2">
              {video.related.map((rel) => (
                <VideoCard
                  key={rel.id}
                  video={rel}
                  layout="compact"
                  onWatch={onSelectVideo}
                  onChannel={onChannel}
                  onAddToQueue={onAddToQueue}
                  onSaveToPlaylist={onOpenPlaylistModal}
                  onDownload={(v) => onDownload(v, 'video', '1080')}
                />
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
