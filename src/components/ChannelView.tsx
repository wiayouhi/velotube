import React, { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import type { ChannelProfile, SubscriptionItem, VideoItem } from '../types';
import { api } from '../lib/api';
import { formatSubscribers, getInitialsColor } from '../lib/format';
import { VideoCard } from './VideoCard';

interface ChannelViewProps {
  channelRef: string;
  fallbackName?: string;
  subscriptions: SubscriptionItem[];
  onWatch: (video: VideoItem) => void;
  onOpenShort: (shortId: string) => void;
  onAddToQueue: (video: VideoItem) => void;
  onWatchLater: (video: VideoItem) => void;
  onSaveToPlaylist: (video: VideoItem) => void;
  onDownload: (video: VideoItem) => void;
  onRefreshSubscriptions: () => void;
}

export const ChannelView: React.FC<ChannelViewProps> = ({
  channelRef,
  fallbackName,
  subscriptions,
  onWatch,
  onOpenShort,
  onAddToQueue,
  onWatchLater,
  onSaveToPlaylist,
  onDownload,
  onRefreshSubscriptions,
}) => {
  const [profile, setProfile] = useState<ChannelProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'videos' | 'shorts' | 'live' | 'about'>('videos');
  const [bannerBroken, setBannerBroken] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .getChannel(channelRef)
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Unable to load channel');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [channelRef]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        <div className="h-44 w-full animate-pulse rounded-2xl bg-[var(--bg-elevated)]" />
        <div className="mt-6 flex items-center gap-4">
          <div className="h-20 w-20 animate-pulse rounded-full bg-[var(--bg-elevated)]" />
          <div className="space-y-2">
            <div className="h-5 w-48 animate-pulse rounded bg-[var(--bg-elevated)]" />
            <div className="h-3.5 w-32 animate-pulse rounded bg-[var(--bg-elevated)]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h2 className="text-lg font-bold">Could not load {fallbackName || channelRef}</h2>
        <p className="mt-1 text-sm text-[var(--ink-secondary)]">{error}</p>
      </div>
    );
  }

  const subRecord = subscriptions.find((s) => s.channelId === profile.id || s.channelHandle === profile.handle);
  const isSubscribed = Boolean(subRecord);

  const handleToggleSub = async () => {
    if (isSubscribed) {
      await api.unsubscribe(subRecord!.channelId);
    } else {
      await api.subscribe({
        channelId: profile.id,
        channelName: profile.name,
        channelHandle: profile.handle,
        channelAvatar: profile.avatar,
        subscriberCount: profile.subscriberCount,
      });
    }
    onRefreshSubscriptions();
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      {/* Banner */}
      {profile.banner && !bannerBroken ? (
        <div className="h-36 w-full overflow-hidden rounded-2xl border border-[var(--border-hairline)] sm:h-52">
          <img
            src={profile.banner}
            alt={profile.name}
            onError={() => setBannerBroken(true)}
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <div
          className="h-32 w-full rounded-2xl border border-[var(--border-hairline)] sm:h-40"
          style={{
            background: `linear-gradient(135deg, ${getInitialsColor(profile.name)}55, var(--bg-surface))`,
          }}
        />
      )}

      {/* Channel Header */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div
            className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border-hairline)] text-2xl font-bold text-white"
            style={{ backgroundColor: getInitialsColor(profile.name) }}
          >
            {profile.avatar ? (
              <img src={profile.avatar} alt={profile.name} className="h-full w-full object-cover" />
            ) : (
              profile.name.charAt(0).toUpperCase()
            )}
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.02em] text-[var(--ink-primary)]">{profile.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--ink-secondary)]">
              {profile.handle && <span>{profile.handle}</span>}
              {profile.subscriberCount ? <span>{formatSubscribers(profile.subscriberCount)}</span> : null}
              <span>{profile.videos.length} videos</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleSub}
            className={`rounded-full px-6 py-2.5 text-sm font-medium transition-opacity hover:opacity-90 ${
              isSubscribed
                ? 'm3-active-pill'
                : 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
            }`}
          >
            {isSubscribed ? 'Subscribed' : 'Subscribe'}
          </button>
          {subRecord && (
            <button
              type="button"
              onClick={async () => {
                await api.toggleNotify(subRecord.channelId, !subRecord.notify);
                onRefreshSubscriptions();
              }}
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
              title="Toggle notifications"
            >
              {subRecord.notify ? (
                <Bell className="h-4 w-4 text-[var(--signal-crimson)]" />
              ) : (
                <BellOff className="h-4 w-4 text-[var(--ink-secondary)]" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Material Design 3 Primary Tabs */}
      <div className="mt-6 flex gap-8 border-b border-[var(--md-sys-color-outline-variant)]">
        {(['videos', 'shorts', 'live', 'about'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`relative h-12 px-2 text-sm font-medium capitalize transition-colors ${
              tab === t ? 'text-[var(--md-sys-color-primary)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {t}
            {tab === t && (
              <span className="absolute inset-x-1 bottom-0 h-[3px] rounded-t-full bg-[var(--md-sys-color-primary)]" />
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="mt-6">
        {tab === 'videos' && (
          <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {profile.videos.map((v) => (
              <VideoCard
                key={v.id}
                video={v}
                onWatch={onWatch}
                onChannel={() => {}}
                onWatchLater={onWatchLater}
                onAddToQueue={onAddToQueue}
                onSaveToPlaylist={onSaveToPlaylist}
                onDownload={onDownload}
              />
            ))}
          </div>
        )}

        {tab === 'shorts' && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {profile.shorts.length === 0 ? (
              <p className="col-span-full text-sm text-[var(--ink-secondary)]">No Shorts on this channel.</p>
            ) : (
              profile.shorts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onOpenShort(s.id)}
                  className="group relative aspect-[9/16] overflow-hidden rounded-xl bg-[var(--bg-elevated)] text-left"
                >
                  <img
                    src={s.thumbnail}
                    alt={s.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-3 text-white">
                    <p className="line-clamp-2 text-xs font-semibold">{s.title}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {tab === 'live' && (
          <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {!profile.live || profile.live.length === 0 ? (
              <p className="col-span-full text-sm text-[var(--ink-secondary)]">No live streams on this channel.</p>
            ) : (
              profile.live.map((v) => (
                <VideoCard
                  key={v.id}
                  video={v}
                  onWatch={onWatch}
                  onChannel={() => {}}
                  onWatchLater={onWatchLater}
                  onAddToQueue={onAddToQueue}
                  onSaveToPlaylist={onSaveToPlaylist}
                  onDownload={onDownload}
                />
              ))
            )}
          </div>
        )}

        {tab === 'about' && (
          <div className="max-w-2xl rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-base font-bold">About {profile.name}</h2>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink-secondary)]">
              {profile.description || 'No channel description provided.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
