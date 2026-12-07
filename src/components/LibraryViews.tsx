import React, { useState } from 'react';
import {
  Trash2,
  Plus,
  Play,
  Download,
  RefreshCw,
  Check,
  X,
  Search,
  Bell,
  BellOff,
  FolderPlus,
} from 'lucide-react';
import type { AppSettings, DownloadItem, Playlist, SubscriptionItem, VideoItem } from '../types';
import { formatBytes, formatSubscribers, getInitialsColor } from '../lib/format';
import { VideoCard } from './VideoCard';

/* ---------------- Subscriptions ---------------- */
export const SubscriptionsView: React.FC<{
  subscriptions: SubscriptionItem[];
  feed: VideoItem[];
  loading: boolean;
  onRefresh: () => void;
  onWatch: (v: VideoItem) => void;
  onChannel: (ref: string, name: string) => void;
  onUnsubscribe: (channelId: string) => void;
  onToggleNotify: (channelId: string, notify: boolean) => void;
  onWatchLater: (v: VideoItem) => void;
  onAddToQueue: (v: VideoItem) => void;
  onSaveToPlaylist: (v: VideoItem) => void;
  onDownload: (v: VideoItem) => void;
}> = ({
  subscriptions,
  feed,
  loading,
  onRefresh,
  onWatch,
  onChannel,
  onUnsubscribe,
  onToggleNotify,
  onWatchLater,
  onAddToQueue,
  onSaveToPlaylist,
  onDownload,
}) => {
  const [manageOpen, setManageOpen] = useState(false);

  return (
    <div className="mx-auto max-w-[1520px] px-4 py-5 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.02em]">Subscriptions</h1>
          <p className="text-sm text-[var(--ink-secondary)]">
            {subscriptions.length} channels followed
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setManageOpen((o) => !o)}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--bg-elevated)]"
          >
            {manageOpen ? 'Back to feed' : 'Manage channels'}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--bg-elevated)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--border-hairline)]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {manageOpen ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {subscriptions.map((sub) => (
            <div
              key={sub.channelId}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
            >
              <button
                type="button"
                onClick={() => onChannel(sub.channelHandle || sub.channelId, sub.channelName)}
                className="flex min-w-0 items-center gap-3 text-left"
              >
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                  style={{ backgroundColor: getInitialsColor(sub.channelName) }}
                >
                  {sub.channelName.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[var(--ink-primary)]">{sub.channelName}</p>
                  <p className="truncate text-xs text-[var(--ink-secondary)]">
                    {sub.channelHandle || formatSubscribers(sub.subscriberCount) || 'Subscribed'}
                  </p>
                </div>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onToggleNotify(sub.channelId, !sub.notify)}
                  className="rounded-lg border border-[var(--border-hairline)] p-2 hover:bg-[var(--bg-elevated)]"
                  title="Toggle notifications"
                >
                  {sub.notify ? (
                    <Bell className="h-4 w-4 text-[var(--signal-crimson)]" />
                  ) : (
                    <BellOff className="h-4 w-4 text-[var(--ink-secondary)]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onUnsubscribe(sub.channelId)}
                  className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:border-[var(--signal-crimson)] hover:text-[var(--signal-crimson)]"
                >
                  Unsubscribe
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : loading && feed.length === 0 ? (
        <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="space-y-3 animate-pulse">
              <div className="aspect-video rounded-xl bg-[var(--bg-elevated)]" />
              <div className="h-4 w-4/5 rounded bg-[var(--bg-elevated)]" />
              <div className="h-3 w-2/5 rounded bg-[var(--bg-elevated)]" />
            </div>
          ))}
        </div>
      ) : feed.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center">
          <p className="text-base font-semibold">No recent uploads loaded</p>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Click Refresh to pull latest videos from your subscribed channels via yt-dlp.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {feed.map((v) => (
            <VideoCard
              key={v.id}
              video={v}
              onWatch={onWatch}
              onChannel={onChannel}
              onWatchLater={onWatchLater}
              onAddToQueue={onAddToQueue}
              onSaveToPlaylist={onSaveToPlaylist}
              onDownload={onDownload}
            />
          ))}
        </div>
      )}
    </div>
  );
};

/* ---------------- History ---------------- */
export const HistoryView: React.FC<{
  items: VideoItem[];
  onWatch: (v: VideoItem) => void;
  onChannel: (ref: string, name: string) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}> = ({ items, onWatch, onChannel, onRemove, onClearAll }) => {
  const [filter, setFilter] = useState('');
  const filtered = items.filter(
    (v) =>
      v.title.toLowerCase().includes(filter.toLowerCase()) ||
      v.channelName.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-[-0.02em]">Watch history</h1>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
            <Search className="h-4 w-4 text-[var(--ink-secondary)]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search watch history"
              className="bg-transparent text-sm outline-none placeholder:text-[var(--ink-secondary)]"
            />
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-semibold text-[var(--signal-crimson)] hover:bg-[var(--signal-crimson)]/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear all history</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--ink-secondary)]">
          Your watch history is empty. Videos you watch will appear here with resume positions.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((v) => (
            <div key={v.id} className="group relative flex items-center gap-2">
              <div className="flex-1">
                <VideoCard video={v} layout="row" onWatch={onWatch} onChannel={onChannel} />
              </div>
              <button
                type="button"
                onClick={() => onRemove(v.id)}
                title="Remove from history"
                className="rounded-lg p-2 text-[var(--ink-secondary)] opacity-0 transition-opacity hover:bg-[var(--bg-elevated)] hover:text-[var(--signal-crimson)] group-hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/* ---------------- Playlists & Watch Later ---------------- */
export const PlaylistsView: React.FC<{
  playlists: Playlist[];
  activePlaylistId: string;
  onSelectPlaylist: (id: string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (id: string) => void;
  onRemoveItem: (playlistId: string, videoId: string) => void;
  onWatch: (v: VideoItem) => void;
  onPlayAll: (items: VideoItem[]) => void;
  onChannel: (ref: string, name: string) => void;
}> = ({
  playlists,
  activePlaylistId,
  onSelectPlaylist,
  onCreatePlaylist,
  onDeletePlaylist,
  onRemoveItem,
  onWatch,
  onPlayAll,
  onChannel,
}) => {
  const [newName, setNewName] = useState('');
  const current = playlists.find((p) => p.id === activePlaylistId) || playlists[0];

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-[-0.02em]">Playlists & Watch later</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            onCreatePlaylist(newName.trim());
            setNewName('');
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name..."
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--signal-crimson)]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--signal-crimson)] px-3.5 py-2 text-sm font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            <span>Create</span>
          </button>
        </form>
      </div>

      {/* Playlist selector pills */}
      <div className="mb-6 flex flex-wrap gap-2">
        {playlists.map((pl) => (
          <button
            key={pl.id}
            type="button"
            onClick={() => onSelectPlaylist(pl.id)}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
              current?.id === pl.id
                ? 'border-[var(--signal-crimson)] bg-[var(--signal-crimson)] text-white'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {pl.name} ({pl.itemCount})
          </button>
        ))}
      </div>

      {current && (
        <div className="glass-panel rounded-2xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
            <div>
              <h2 className="text-lg font-bold">{current.name}</h2>
              <p className="text-xs text-[var(--ink-secondary)]">{current.itemCount} videos</p>
            </div>
            <div className="flex items-center gap-2">
              {current.items && current.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => onPlayAll(current.items!)}
                  className="inline-flex items-center gap-2 rounded-full bg-[var(--signal-crimson)] px-4 py-2 text-sm font-semibold text-white"
                >
                  <Play className="h-4 w-4" />
                  <span>Play all</span>
                </button>
              )}
              {!current.isSystem && (
                <button
                  type="button"
                  onClick={() => onDeletePlaylist(current.id)}
                  className="rounded-lg border border-[var(--border-hairline)] p-2 text-[var(--ink-secondary)] hover:text-[var(--signal-crimson)]"
                  title="Delete playlist"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {!current.items || current.items.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--ink-secondary)]">
              No videos in this playlist yet. Use the Save action on any video to add it.
            </p>
          ) : (
            <div className="space-y-3">
              {current.items.map((item) => (
                <div key={item.id} className="group flex items-center gap-2">
                  <div className="flex-1">
                    <VideoCard video={item} layout="row" onWatch={onWatch} onChannel={onChannel} />
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(current.id, item.id)}
                    title="Remove from playlist"
                    className="rounded-lg p-2 text-[var(--ink-secondary)] opacity-0 hover:bg-[var(--bg-elevated)] hover:text-[var(--signal-crimson)] group-hover:opacity-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ---------------- Liked Videos ---------------- */
export const LikedView: React.FC<{
  items: VideoItem[];
  onWatch: (v: VideoItem) => void;
  onChannel: (ref: string, name: string) => void;
}> = ({ items, onWatch, onChannel }) => (
  <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
    <h1 className="mb-5 text-xl font-bold tracking-[-0.02em]">Liked videos ({items.length})</h1>
    {items.length === 0 ? (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--ink-secondary)]">
        Videos you like appear here.
      </div>
    ) : (
      <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((v) => (
          <VideoCard key={v.id} video={v} onWatch={onWatch} onChannel={onChannel} />
        ))}
      </div>
    )}
  </div>
);

/* ---------------- Downloads ---------------- */
export const DownloadsView: React.FC<{
  downloads: DownloadItem[];
  onDelete: (id: string) => void;
}> = ({ downloads, onDelete }) => (
  <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
    <div className="mb-5">
      <h1 className="text-xl font-bold tracking-[-0.02em]">Offline downloads</h1>
      <p className="text-sm text-[var(--ink-secondary)]">
        Saved locally via yt-dlp + FFmpeg in full quality without ads.
      </p>
    </div>

    {downloads.length === 0 ? (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--ink-secondary)]">
        No downloads yet. Click Download on any video card or watch page to save MP4 or MP3.
      </div>
    ) : (
      <div className="space-y-3">
        {downloads.map((d) => (
          <div
            key={d.id}
            className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-3.5"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <img
                src={d.thumbnail}
                alt={d.title}
                className="aspect-video w-32 shrink-0 rounded-lg bg-[var(--bg-elevated)] object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{d.title}</p>
                <p className="text-xs text-[var(--ink-secondary)]">
                  {d.channelName} • {d.formatLabel}
                  {d.fileSize > 0 ? ` • ${formatBytes(d.fileSize)}` : ''}
                </p>

                {d.status === 'downloading' || d.status === 'processing' ? (
                  <div className="mt-2">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div
                        className="h-full bg-[var(--signal-crimson)] transition-all duration-300"
                        style={{ width: `${d.progress}%` }}
                      />
                    </div>
                    <p className="font-mono-num mt-1 text-[11px] text-[var(--ink-secondary)]">
                      {d.status === 'processing' ? 'Merging audio & video with FFmpeg...' : `${d.progress.toFixed(0)}%`}
                    </p>
                  </div>
                ) : d.status === 'error' ? (
                  <p className="mt-1 text-xs text-[var(--signal-crimson)]">{d.error || 'Download failed'}</p>
                ) : (
                  <p className="mt-1 text-xs text-emerald-400">Ready to save</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {d.status === 'completed' && (
                <a
                  href={`/api/downloads/${d.id}/file`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--signal-crimson)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Save file</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => onDelete(d.id)}
                className="rounded-lg border border-[var(--border-hairline)] p-2 text-[var(--ink-secondary)] hover:text-[var(--signal-crimson)]"
                title="Delete download"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

/* ---------------- Modals ---------------- */
export const PlaylistPickerModal: React.FC<{
  video: VideoItem | null;
  playlists: Playlist[];
  onClose: () => void;
  onToggleItem: (playlistId: string, video: VideoItem, exists: boolean) => void;
  onCreatePlaylist: (name: string) => void;
}> = ({ video, playlists, onClose, onToggleItem, onCreatePlaylist }) => {
  const [name, setName] = useState('');
  if (!video) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-popover w-full max-w-sm rounded-2xl p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold">Save video to...</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-[var(--bg-elevated)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-60 space-y-1.5 overflow-y-auto">
          {playlists.map((pl) => {
            const exists = Boolean(pl.items?.some((i) => i.id === video.id));
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => onToggleItem(pl.id, video, exists)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm hover:bg-[var(--bg-elevated)]"
              >
                <span>{pl.name}</span>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded border ${
                    exists
                      ? 'border-[var(--signal-crimson)] bg-[var(--signal-crimson)] text-white'
                      : 'border-[var(--border-hairline)]'
                  }`}
                >
                  {exists && <Check className="h-3.5 w-3.5" />}
                </span>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onCreatePlaylist(name.trim());
            setName('');
          }}
          className="mt-4 flex items-center gap-2 border-t border-[var(--border-hairline)] pt-3"
        >
          <FolderPlus className="h-4 w-4 text-[var(--ink-secondary)]" />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Create new playlist..."
            className="flex-1 bg-transparent text-sm outline-none"
          />
          <button type="submit" className="text-xs font-semibold text-[var(--signal-crimson)]">
            Create
          </button>
        </form>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<{
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onUpdate: (patch: Partial<AppSettings>) => void;
}> = ({ open, settings, onClose, onUpdate }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-popover w-full max-w-md rounded-2xl p-5"
      >
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
          <h2 className="text-base font-bold">Playback & appearance settings</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-[var(--bg-elevated)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium">Appearance</p>
              <p className="text-xs text-[var(--ink-secondary)]">Switch between Studio Slate and Daylight Paper</p>
            </div>
            <div className="flex rounded-lg border border-[var(--border-hairline)] p-0.5">
              <button
                type="button"
                onClick={() => onUpdate({ theme: 'dark' })}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${
                  settings.theme === 'dark' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                }`}
              >
                Dark
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ theme: 'light' })}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${
                  settings.theme === 'light' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                }`}
              >
                Light
              </button>
            </div>
          </div>

          <SettingToggle
            label="SponsorBlock auto-skip"
            desc="Automatically skip sponsored segments, intros, and self-promos"
            checked={settings.sponsorBlock}
            onChange={(v) => onUpdate({ sponsorBlock: v })}
          />
          <SettingToggle
            label="Ambient cinema glow"
            desc="Sample video colors for subtle atmospheric backdrop"
            checked={settings.ambientMode}
            onChange={(v) => onUpdate({ ambientMode: v })}
          />
          <SettingToggle
            label="Autoplay next video"
            desc="Automatically queue and play the next video after a 5s countdown"
            checked={settings.autoplay}
            onChange={(v) => onUpdate({ autoplay: v })}
          />
          <SettingToggle
            label="Background audio play"
            desc="Keep music and video audio playing when switching browser tabs"
            checked={settings.backgroundPlay}
            onChange={(v) => onUpdate({ backgroundPlay: v })}
          />
          <SettingToggle
            label="Pause watch history"
            desc="Stop saving newly watched videos and playback positions"
            checked={settings.pauseHistory}
            onChange={(v) => onUpdate({ pauseHistory: v })}
          />

          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium">Preferred quality</p>
              <p className="text-xs text-[var(--ink-secondary)]">Default stream resolution when opening videos</p>
            </div>
            <select
              value={settings.defaultQuality}
              onChange={(e) => onUpdate({ defaultQuality: e.target.value })}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium outline-none"
            >
              <option value="2160">2160p (4K)</option>
              <option value="1440">1440p (2K)</option>
              <option value="1080">1080p HD</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
              <option value="360">360p (Fast)</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};

const SettingToggle: React.FC<{
  label: string;
  desc: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <label className="flex cursor-pointer items-center justify-between gap-4">
    <div>
      <p className="font-medium">{label}</p>
      <p className="text-xs text-[var(--ink-secondary)]">{desc}</p>
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 accent-[var(--signal-crimson)]"
    />
  </label>
);
