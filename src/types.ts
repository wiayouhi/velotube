export interface VideoItem {
  id: string;
  title: string;
  channelId: string;
  channelName: string;
  channelHandle?: string;
  channelAvatar?: string;
  thumbnail: string;
  duration: number;
  durationText?: string;
  viewCount?: number;
  uploadDate?: string;
  category?: string;
  isShort?: boolean;
  isLive?: boolean;
  progressSeconds?: number;
}

export interface StreamFormat {
  itag: string;
  label: string;
  height: number;
  fps: number;
  ext: string;
  vcodec: string;
  acodec: string;
  url: string;
  filesize?: number;
  isMuxed: boolean;
  isAudioOnly: boolean;
}

export interface SubtitleTrack {
  lang: string;
  label: string;
  url: string;
  isAuto: boolean;
}

export interface ChapterItem {
  title: string;
  start_time: number;
  end_time: number;
}

export interface SponsorSegment {
  category: string;
  segment: [number, number];
  UUID: string;
}

export interface VideoDetails extends VideoItem {
  description: string;
  liveManifestUrl?: string;
  likeCount?: number;
  subscriberCount?: number;
  tags: string[];
  chapters: ChapterItem[];
  subtitles: SubtitleTrack[];
  muxedFormats: StreamFormat[];
  videoFormats: StreamFormat[];
  audioFormats: StreamFormat[];
  sponsorSegments: SponsorSegment[];
  related: VideoItem[];
  userState: {
    likeStatus: 'like' | 'dislike' | null;
    subscribed: boolean;
    notify: boolean;
    inWatchLater: boolean;
    playlistIds: string[];
    resumeAt: number;
  };
}

export interface CommentItem {
  id: string;
  author: string;
  authorThumbnail?: string;
  text: string;
  likes: number;
  timeText: string;
  isPinned?: boolean;
  isHearted?: boolean;
  isOwner?: boolean;
  replyCount?: number;
  isLocal?: boolean;
}

export interface SubscriptionItem {
  channelId: string;
  channelName: string;
  channelHandle: string;
  channelAvatar: string;
  subscriberCount?: number;
  notify: boolean;
  subscribedAt: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  itemCount: number;
  thumbnail?: string;
  items?: VideoItem[];
}

export interface DownloadItem {
  id: string;
  videoId: string;
  title: string;
  channelName: string;
  thumbnail: string;
  formatLabel: string;
  fileName: string;
  fileSize: number;
  status: 'queued' | 'downloading' | 'processing' | 'completed' | 'error';
  progress: number;
  error?: string;
  createdAt: string;
}

export interface MusicShelf {
  title: string;
  items: VideoItem[];
}

export interface FeedResponse {
  items: VideoItem[];
  category: string;
  source?: 'youtube_account' | 'learned_affinity' | 'innertube' | 'ytdlp';
  affinityTopics?: string[];
  shelves?: MusicShelf[];
  continuation?: string | null;
}

export interface DailyMix {
  id: string;
  title: string;
  badge: string;
  subtitle: string;
  thumbnail: string;
  items: VideoItem[];
}

export interface AccountSession {
  mode: 'guest' | 'local_account' | 'google_oauth' | 'youtube_cookies';
  name: string;
  handle: string;
  email: string;
  avatar: string;
  googleClientId: string;
  envGoogleConfigured?: boolean;
  oauthToken: string;
  hasCookies: boolean;
  syncedAt: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  accentColor: string;
  sponsorBlock: boolean;
  ambientMode: boolean;
  autoplay: boolean;
  backgroundPlay: boolean;
  defaultQuality: string;
  pauseHistory: boolean;
}

export interface ChannelProfile {
  id: string;
  name: string;
  handle: string;
  description: string;
  avatar: string;
  banner: string;
  subscriberCount?: number;
  videos: VideoItem[];
  shorts: VideoItem[];
  live?: VideoItem[];
}
