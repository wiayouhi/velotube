import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Clock, ListPlus, MoreVertical, Play, Download, User, EyeOff, Check } from 'lucide-react';
import type { VideoItem } from '../types';
import { formatTimecode, formatUploadDate, formatViews, getInitialsColor } from '../lib/format';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact';
  onWatch: (video: VideoItem) => void;
  onChannel: (channelRef: string, channelName: string) => void;
  onWatchLater?: (video: VideoItem) => void;
  onAddToQueue?: (video: VideoItem) => void;
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
  onHide?: (videoId: string) => void;
  inWatchLater?: boolean;
}

export const VideoCard: React.FC<VideoCardProps> = ({
  video,
  layout = 'grid',
  onWatch,
  onChannel,
  onWatchLater,
  onAddToQueue,
  onSaveToPlaylist,
  onDownload,
  onHide,
  inWatchLater = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [queuedFlash, setQueuedFlash] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuOpen]);

  const progressPct =
    video.progressSeconds && video.duration > 0
      ? Math.min(100, Math.round((video.progressSeconds / video.duration) * 100))
      : 0;

  const durationLabel = video.isLive
    ? 'LIVE'
    : video.durationText || (video.duration > 0 ? formatTimecode(video.duration) : '');

  const avatarBg = getInitialsColor(video.channelName || 'V');
  const initial = (video.channelName || 'V').trim().charAt(0).toUpperCase();

  const handleQueue = (e: React.MouseEvent) => {
    e.stopPropagation();
    onAddToQueue?.(video);
    setQueuedFlash(true);
    setTimeout(() => setQueuedFlash(false), 1200);
  };

  const fallbackThumb = `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;

  if (layout === 'compact' || layout === 'row') {
    const isCompact = layout === 'compact';
    return (
      <div
        className={`group relative flex rounded-[20px] transition-colors duration-200 ${
          isCompact
            ? 'gap-3 p-2 hover:bg-[var(--md-surface-container-high)]'
            : 'm3-surface flex-col gap-3 p-3 hover:bg-[var(--md-surface-container-high)] sm:flex-row'
        }`}
      >
        <button
          type="button"
          onClick={() => onWatch(video)}
          className={`relative shrink-0 overflow-hidden rounded-2xl bg-black/40 text-left ${
            isCompact ? 'w-40 sm:w-44 aspect-video' : 'w-full sm:w-72 aspect-video'
          }`}
        >
          <img
            src={video.thumbnail || fallbackThumb}
            alt={video.title}
            loading="lazy"
            onError={(e) => {
              if (e.currentTarget.src !== fallbackThumb) e.currentTarget.src = fallbackThumb;
            }}
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
          {durationLabel && (
            <span
              className={`font-mono-num absolute bottom-1.5 right-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none backdrop-blur-md ${
                video.isLive
                  ? 'bg-[var(--signal-crimson)]/90 text-white'
                  : 'border border-white/15 bg-black/65 text-white'
              }`}
            >
              {durationLabel}
            </span>
          )}
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
              <div className="h-full bg-[var(--signal-crimson)]" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </button>

        <div className="min-w-0 flex-1 py-0.5 pr-6">
          <button
            type="button"
            onClick={() => onWatch(video)}
            className="line-clamp-2 text-left text-sm font-semibold leading-snug text-[var(--ink-primary)] transition-colors hover:text-[var(--signal-crimson)]"
          >
            {video.title}
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[var(--ink-secondary)]">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChannel(video.channelHandle || video.channelId, video.channelName);
              }}
              className="truncate hover:text-[var(--ink-primary)]"
            >
              {video.channelName}
            </button>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--ink-secondary)]">
            {video.viewCount ? <span>{formatViews(video.viewCount)}</span> : null}
            {formatUploadDate(video.uploadDate) || video.uploadDate ? (
              <span>{formatUploadDate(video.uploadDate) || video.uploadDate}</span>
            ) : null}
          </div>
        </div>

        <div ref={menuRef} className="absolute right-1.5 top-1.5">
          <button
            type="button"
            aria-label="Video actions"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((o) => !o);
            }}
            className="rounded-full p-2 text-[var(--ink-secondary)] opacity-100 transition-opacity hover:bg-white/10 hover:text-[var(--ink-primary)] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <ContextMenu
              video={video}
              inWatchLater={inWatchLater}
              onWatch={() => {
                setMenuOpen(false);
                onWatch(video);
              }}
              onWatchLater={() => {
                setMenuOpen(false);
                onWatchLater?.(video);
              }}
              onAddToQueue={() => {
                setMenuOpen(false);
                onAddToQueue?.(video);
              }}
              onSaveToPlaylist={() => {
                setMenuOpen(false);
                onSaveToPlaylist?.(video);
              }}
              onDownload={() => {
                setMenuOpen(false);
                onDownload?.(video);
              }}
              onChannel={() => {
                setMenuOpen(false);
                onChannel(video.channelHandle || video.channelId, video.channelName);
              }}
              onHide={
                onHide
                  ? () => {
                      setMenuOpen(false);
                      onHide(video.id);
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <article className="group relative flex flex-col rounded-[22px] border border-transparent bg-[var(--md-surface-container-low)]/60 p-2.5 transition-all duration-200 hover:border-[var(--border-hairline)] hover:bg-[var(--md-surface-container)]">
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black/40">
        <button
          type="button"
          onClick={() => onWatch(video)}
          className="block h-full w-full text-left"
          aria-label={`Watch ${video.title}`}
        >
          <img
            src={video.thumbnail || fallbackThumb}
            alt={video.title}
            loading="lazy"
            onError={(e) => {
              if (e.currentTarget.src !== fallbackThumb) e.currentTarget.src = fallbackThumb;
            }}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        </button>

        {/* Quick hover actions */}
        <div className="pointer-events-none absolute right-2 top-2 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100">
          {onWatchLater && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWatchLater(video);
              }}
              title={inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/20 bg-black/60 text-white backdrop-blur-md transition-colors hover:bg-[var(--signal-crimson)]"
            >
              {inWatchLater ? <Check className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
            </button>
          )}
          {onAddToQueue && (
            <button
              type="button"
              onClick={handleQueue}
              title="Add to queue"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/20 bg-black/60 text-white backdrop-blur-md transition-colors hover:bg-[var(--signal-crimson)]"
            >
              {queuedFlash ? <Check className="h-4 w-4" /> : <ListPlus className="h-4 w-4" />}
            </button>
          )}
        </div>

        {durationLabel && (
          <span
            className={`font-mono-num pointer-events-none absolute bottom-2 right-2 rounded-md px-1.5 py-0.5 text-xs font-medium leading-none backdrop-blur-md ${
              video.isLive
                ? 'bg-[var(--signal-crimson)]/90 text-white'
                : 'border border-white/15 bg-black/65 text-white'
            }`}
          >
            {durationLabel}
          </span>
        )}

        {progressPct > 0 && (
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-1 bg-white/25">
            <div className="h-full bg-[var(--signal-crimson)]" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      <div className="relative mt-3 flex items-start gap-3 pr-7">
        <button
          type="button"
          onClick={() => onChannel(video.channelHandle || video.channelId, video.channelName)}
          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 text-xs font-semibold text-white transition-transform hover:scale-105"
          style={{ backgroundColor: avatarBg }}
          title={video.channelName}
        >
          {video.channelAvatar ? (
            <img src={video.channelAvatar} alt={video.channelName} className="h-full w-full object-cover" />
          ) : (
            initial
          )}
        </button>

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onWatch(video)}
            className="line-clamp-2 text-left text-[15px] font-semibold leading-[1.35] tracking-[-0.01em] text-[var(--ink-primary)] transition-colors hover:text-[var(--signal-crimson)]"
          >
            {video.title}
          </button>

          <button
            type="button"
            onClick={() => onChannel(video.channelHandle || video.channelId, video.channelName)}
            className="mt-1 block truncate text-[13px] text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)]"
          >
            {video.channelName}
          </button>

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--ink-secondary)]">
            {video.viewCount ? <span>{formatViews(video.viewCount)}</span> : null}
            {formatUploadDate(video.uploadDate) || video.uploadDate ? (
              <span>{formatUploadDate(video.uploadDate) || video.uploadDate}</span>
            ) : null}
          </div>
        </div>

        <div ref={menuRef} className="absolute right-0 top-0">
          <button
            type="button"
            aria-label="More options"
            onClick={() => setMenuOpen((o) => !o)}
            className="rounded-full p-2 text-[var(--ink-secondary)] opacity-100 transition-opacity hover:bg-white/10 hover:text-[var(--ink-primary)] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <ContextMenu
              video={video}
              inWatchLater={inWatchLater}
              onWatch={() => {
                setMenuOpen(false);
                onWatch(video);
              }}
              onWatchLater={() => {
                setMenuOpen(false);
                onWatchLater?.(video);
              }}
              onAddToQueue={() => {
                setMenuOpen(false);
                onAddToQueue?.(video);
              }}
              onSaveToPlaylist={() => {
                setMenuOpen(false);
                onSaveToPlaylist?.(video);
              }}
              onDownload={() => {
                setMenuOpen(false);
                onDownload?.(video);
              }}
              onChannel={() => {
                setMenuOpen(false);
                onChannel(video.channelHandle || video.channelId, video.channelName);
              }}
              onHide={
                onHide
                  ? () => {
                      setMenuOpen(false);
                      onHide(video.id);
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>
    </article>
  );
};

interface ContextMenuProps {
  video: VideoItem;
  inWatchLater: boolean;
  onWatch: () => void;
  onWatchLater: () => void;
  onAddToQueue: () => void;
  onSaveToPlaylist: () => void;
  onDownload: () => void;
  onChannel: () => void;
  onHide?: () => void;
}

const ContextMenu: React.FC<ContextMenuProps> = ({
  inWatchLater,
  onWatch,
  onWatchLater,
  onAddToQueue,
  onSaveToPlaylist,
  onDownload,
  onChannel,
  onHide,
}) => (
  <motion.div
    initial={{ opacity: 0, scale: 0.94, y: -4 }}
    animate={{ opacity: 1, scale: 1, y: 0 }}
    transition={{ type: 'spring', stiffness: 450, damping: 30 }}
    className="glass-popover absolute right-0 top-8 z-40 w-52 rounded-2xl p-1.5"
  >
    <MenuItem icon={<Play className="h-4 w-4" />} label="Play now" onClick={onWatch} />
    <MenuItem icon={<ListPlus className="h-4 w-4" />} label="Add to queue" onClick={onAddToQueue} />
    <MenuItem
      icon={<Clock className="h-4 w-4" />}
      label={inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}
      onClick={onWatchLater}
    />
    <MenuItem icon={<ListPlus className="h-4 w-4" />} label="Save to playlist" onClick={onSaveToPlaylist} />
    <MenuItem icon={<Download className="h-4 w-4" />} label="Download MP4" onClick={onDownload} />
    <MenuItem icon={<User className="h-4 w-4" />} label="Go to channel" onClick={onChannel} />
    {onHide && (
      <>
        <div className="my-1 border-t border-[var(--border-hairline)]" />
        <MenuItem icon={<EyeOff className="h-4 w-4" />} label="Not interested" onClick={onHide} />
      </>
    )}
  </motion.div>
);

const MenuItem: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void }> = ({
  icon,
  label,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors hover:bg-white/10"
  >
    <span className="text-[var(--ink-secondary)]">{icon}</span>
    <span>{label}</span>
  </button>
);
