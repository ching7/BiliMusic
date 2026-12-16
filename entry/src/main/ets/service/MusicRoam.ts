import { Track } from '../model/MusicModels';
import { PopularVideo, MusicCenterItem, MusicCenterRelatedArchive } from '../api/BilibiliApi';
import { PlaySession } from './PlaySessionStore';
import { daySegmentIndexOfHour } from '../common/DaySegments';

// 音乐分区也有访谈、预告和段子。漫游只收有完整歌曲特征的条目。
const SONG_TYPES: number[] = [28, 29, 30, 31, 59, 193, 265];
const SONG_CATEGORIES: string[] = ['原创音乐', '音乐现场', 'VOCALOID·UTAU', '翻唱', '演奏', 'MV', 'AI音乐', '音乐综合'];
const NOT_SONG: RegExp = /网盘|资源包|资源领取|打包下载|下载链接|教程|教学|讲解|解说|分析|解析|音高测量|音高检测|音域测量|动态谱|打分视频|扒谱|鼓谱|乐评|盘点|采访|访谈|纪录片|花絮|考古|挑战|测评|评测|混剪|开箱|排行榜|直播|制作过程|演唱会全程|猜歌|听歌识曲|电台|播客|有声书|相声|脱口秀|小品|剧情|搞笑|整活|变装|配音|预告|幕后|彩排|游戏实况|双人对决|游戏攻略|鬼畜|片段|剪辑|舞蹈教学|练习室|串烧|合集|一口气听|带你听|猜曲|金曲回顾|金曲回忆|歌曲推荐|歌单推荐|歌曲分享会|串联|混音串联|(?:\d+|[二三四五六七八九十百两]+)\s*首|(?:^|[^a-z])(?:medley|mashup|playlist|top\s*\d+)(?=$|[^a-z])|reaction|trailer|teaser|behind the scenes|vlog|podcast|interview|making of|dance practice|shorts/i;
const MUSIC_TAG: RegExp = /无损|高音质|录音棚|歌词版?|纯享|单曲|翻唱|演奏|演唱|原唱|原曲|填词|原声|钢琴版|吉他版|音乐会|官方音频|官方音源|中字MV|官方MV|完整版MV|官方音乐视频|공식(?:\s*MV)?|(?:^|[^a-z])(?:hi-?res|flac|ost|m\/?v|music video|cover|live|lyrics?|official (?:music )?(?:video|audio))(?=$|[^a-z])/i;
const SONG_TITLE: RegExp = /《[^》]+》|「[^」]+」|.{2,}\s+[-–—]\s+.{2,}/;

function validSong(title: string, duration: number): boolean {
  return !!title && duration >= 90 && duration <= 540 && !NOT_SONG.test(title.normalize('NFKC'));
}

export function isSongVideo(video: PopularVideo): boolean {
  if (!video.bvid || !SONG_TYPES.includes(video.tid ?? 0) || !validSong(video.title, video.duration)) {
    return false;
  }
  return MUSIC_TAG.test(video.title.normalize('NFKC')) || SONG_TITLE.test(video.title);
}

function songKey(title: string): string {
  return title.normalize('NFKC').toLowerCase().replace(/[\s'’"·\-_.!！?？,，。]/g, '');
}

// 音乐中心的歌名可能只标识背景音乐。核对真正提供音频的投稿，避免拿到舞蹈或影视片段。
export function isCenterSong(item: MusicCenterItem): boolean {
  const archive: MusicCenterRelatedArchive | undefined = item.related_archive ?? item.relatedArchive;
  const title: string = (item.music_title ?? item.musicTitle ?? '').trim();
  if (!archive?.bvid || !archive.title || !title || !SONG_CATEGORIES.includes(archive.fname ?? '') ||
    !validSong(archive.title, archive.duration ?? 0) || NOT_SONG.test(title)) {
    return false;
  }
  const base: string = songKey(title.replace(/\s*[(（][^()（）]*[)）]\s*$/, ''));
  return base.length > 0 && songKey(archive.title).includes(base);
}

export function isMusicTrack(t: Track): boolean {
  return !!t.id && !!t.bvid && !t.isLive && musicEvidence(t.id, t.category, t.title, t.duration);
}

// 已核对榜单歌名和歌手时，允许 MV 分区的官方投稿仅用歌名做标题。
export function isChartTrack(t: Track): boolean {
  return isMusicTrack(t) || (!!t.bvid && !t.isLive && t.category === 'MV' && validSong(t.title, t.duration));
}

function musicEvidence(id: string, category: string | undefined, title: string, duration: number): boolean {
  if (!validSong(title, duration)) {
    return false;
  }
  if (category && !SONG_CATEGORIES.includes(category)) {
    return false;
  }
  // 旧版的音乐中心缓存只保存了歌名，无法判断 BV 对应的是歌曲还是仅仅用了这段 BGM。
  if (/^MA\d+$/.test(id)) {
    return !!category;
  }
  const tag: boolean = MUSIC_TAG.test(title.normalize('NFKC'));
  return category ? tag || SONG_TITLE.test(title) : tag && SONG_TITLE.test(title);
}

export function uniqueSongs(tracks: Track[]): Track[] {
  const ids: Set<string> = new Set<string>();
  const videos: Set<string> = new Set<string>();
  return tracks.filter((t: Track): boolean => {
    if (!t.bvid || !t.id || t.isLive || ids.has(t.id) || videos.has(t.bvid)) {
      return false;
    }
    ids.add(t.id);
    videos.add(t.bvid);
    return true;
  });
}

function alternateVersion(t: Track): boolean {
  return t.category === '翻唱' || t.category === 'AI音乐' ||
    /翻唱|翻弹|填词|变速|慢速|加速版|改编版|(?:^|[^a-z])(?:ai|cover|remix|mashup)(?![a-z])/i.test(t.title.normalize('NFKC'));
}

interface WeightedTrack {
  track: Track;
  priority: number;
}

// 加权无放回抽样。短暂划过的记录不累计偏好，避免一次循环无限放大权重。
export class MusicRoam {
  private heard: Set<string> = new Set<string>();
  private artists: Map<string, number> = new Map<string, number>();
  private weights: Map<string, number> = new Map<string, number>();
  private familiar: Track[] = [];
  private skipped: Set<string> = new Set<string>();
  // 只计不同日期，单日循环再多次也不推断为固定习惯。
  private slotDays: Map<string, Set<string>> = new Map<string, Set<string>>();
  private justPlayed: Set<string> = new Set<string>();

  constructor(favorites: Track[], recent: Track[], sessions: PlaySession[]) {
    const liked: Track[] = uniqueSongs(favorites.filter(isMusicTrack));
    const heard: Track[] = uniqueSongs(recent.filter(isMusicTrack));
    const confirmed: Set<string> = new Set<string>(liked.concat(heard).map((t: Track): string => t.bvid));
    const attempted: Set<string> = new Set<string>();
    const short: Set<string> = new Set<string>();
    const now: number = Date.now();
    const slot: number = daySegmentIndexOfHour(new Date(now).getHours());
    for (const t of liked) {
      this.count(t.bvid, t.artist, 5);
    }
    // querySessions 按时间升序。单次中断不判为不喜欢，随后有效收听清除跳过记录。
    for (const s of sessions) {
      if (!s.bvid || (!s.category && !confirmed.has(s.bvid)) ||
        !musicEvidence(s.trackId, s.category, s.title, s.durationMs / 1000)) {
        continue;
      }
      attempted.add(s.bvid);
      const days: number = Math.max(0, now - (s.startedAt || now)) / 86400000;
      if (s.completed || s.ms >= 30000) {
        short.delete(s.bvid);
        this.skipped.delete(s.bvid);
        if (s.startedAt > 0 && s.startedAt <= now && days <= 30 && s.ms >= 30000) {
          const played: Date = new Date(s.startedAt);
          if (daySegmentIndexOfHour(played.getHours()) === slot) {
            const day: string = played.toDateString();
            this.recordDay('bv:' + s.bvid, day);
            if (s.upMid || s.artist) {
              this.recordDay(s.upMid ? 'up:' + s.upMid : 'name:' + songKey(s.artist), day);
            }
          }
        }
        const full: boolean = s.completed || s.ms >= s.durationMs * 0.8;
        this.count(s.bvid, s.artist, (full ? 4 : 1.5) * Math.pow(0.5, days / 14));
      } else if (days <= 7 && s.ms < 15000) {
        if (short.has(s.bvid)) {
          this.skipped.add(s.bvid);
        }
        short.add(s.bvid);
      } else {
        short.delete(s.bvid);
      }
    }
    for (const t of liked) {
      this.skipped.delete(t.bvid);
    }
    for (const t of heard) {
      if (this.justPlayed.size < 8) {
        this.justPlayed.add(t.bvid);
      }
      // 兼容没有收听日志的旧记录。已知只听过几秒的歌曲不作为偏好种子。
      if (!attempted.has(t.bvid)) {
        this.count(t.bvid, t.artist, 1);
      }
    }
    this.familiar = uniqueSongs(liked.concat(heard)).filter((t: Track): boolean =>
      this.heard.has(t.bvid) && !this.skipped.has(t.bvid));
  }

  private recordDay(key: string, day: string): void {
    const days: Set<string> = this.slotDays.get(key) ?? new Set<string>();
    if (days.size < 4) {
      days.add(day);
      this.slotDays.set(key, days);
    }
  }

  // 一次偶遇不加分，歌曲与发布者只取较高项，避免重复计权。
  timePreference(t: Track): number {
    const repeats: number = this.slotDays.get('bv:' + t.bvid)?.size ?? 0;
    const creator: string = t.upMid ? 'up:' + t.upMid : 'name:' + songKey(t.artist);
    const days: number = this.slotDays.get(creator)?.size ?? 0;
    return Math.max(0, (repeats - 1) * 0.5, (days - 1) * 0.25);
  }

  private count(bvid: string, artist: string, amount: number): void {
    if (!bvid) {
      return;
    }
    this.heard.add(bvid);
    this.weights.set(bvid, Math.min(12, (this.weights.get(bvid) ?? 0) + amount));
    if (artist) {
      const key: string = songKey(artist);
      this.artists.set(key, Math.min(12, (this.artists.get(key) ?? 0) + amount));
    }
  }

  private sample(tracks: Track[], novel: boolean, discovery: boolean = false): Track[] {
    const weighted: WeightedTrack[] = tracks.map((t: Track): WeightedTrack => {
      const affinity: number = this.artists.get(songKey(t.artist)) ?? 0;
      const familiar: number = discovery ? 0 : this.weights.get(t.bvid) ?? 0;
      const taste: number = novel ? 1 / (1 + Math.sqrt(affinity)) : 1 + familiar + Math.sqrt(affinity);
      const alternate: boolean = !this.heard.has(t.bvid) && alternateVersion(t);
      const quality: number = alternate ? 0.25 : (/^MA\d+$/.test(t.id) || t.category === 'MV' ? 2 : 1);
      const cooldown: number = this.justPlayed.has(t.bvid) ? 0.2 : 1;
      const timing: number = novel ? 1 : 1 + this.timePreference(t);
      const weight: number = taste * quality * cooldown * timing;
      return { track: t, priority: -Math.log(1 - Math.random()) / weight };
    });
    return weighted.sort((a: WeightedTrack, b: WeightedTrack): number => a.priority - b.priority)
      .map((entry: WeightedTrack): Track => entry.track);
  }

  knows(t: Track): boolean {
    return this.heard.has(t.bvid);
  }

  momentCandidates(pool: Track[], current: string): Track[] {
    const tracks: Track[] = uniqueSongs(this.familiar.concat(pool).filter(isMusicTrack))
      .filter((t: Track): boolean => t.bvid !== current && !this.skipped.has(t.bvid));
    return this.sample(tracks, false);
  }

  seed(): string {
    if (this.familiar.length > 0) {
      return this.sample(this.familiar, false)[0].bvid;
    }
    // 最近播放只保留七天。没有近期列表时仍可利用本月的有效收听记录。
    let seed: string = '';
    let best: number = Number.POSITIVE_INFINITY;
    this.weights.forEach((weight: number, bvid: string): void => {
      if (this.skipped.has(bvid)) {
        return;
      }
      const priority: number = -Math.log(1 - Math.random()) / weight;
      if (priority < best) {
        best = priority;
        seed = bvid;
      }
    });
    return seed;
  }

  // 保留抽样结果和各模式的熟歌配额，只在同一个候选池里错开连续出现的歌手。
  private take(pool: Track[], previous: string): Track | undefined {
    if (!pool.length || !previous || songKey(pool[0].artist) !== previous) {
      return pool.shift();
    }
    const next: number = pool.findIndex((t: Track): boolean => songKey(t.artist) !== previous);
    return next < 0 ? pool.shift() : pool.splice(next, 1)[0];
  }

  // 首页只排新拿到的这一页，翻页不会让用户正在看的行换位置。
  recommend(pool: Track[], related: Track[], previous: string[]): Track[] {
    const relatedIds: Set<string> = new Set<string>(related.map((t: Track): string => t.bvid));
    const seen: Set<string> = new Set<string>(previous);
    const all: Track[] = uniqueSongs(pool.concat(related)).filter((t: Track): boolean =>
      isMusicTrack(t) && !this.skipped.has(t.bvid));
    const fresh: Track[] = this.sample(all.filter((t: Track): boolean =>
      !seen.has(t.bvid) && !this.justPlayed.has(t.bvid)), false, true);
    // 先排原版，再排没听过的翻唱和改编，最后回填刚看过或听过的歌曲。
    const personal: Track[] = [];
    const other: Track[] = [];
    const alternate: Track[] = [];
    for (const t of fresh) {
      if (alternateVersion(t) && !this.heard.has(t.bvid)) {
        alternate.push(t);
      } else if (relatedIds.has(t.bvid) || this.artists.has(songKey(t.artist))) {
        personal.push(t);
      } else {
        other.push(t);
      }
    }
    const later: Track[] = this.sample(all.filter((t: Track): boolean =>
      seen.has(t.bvid) || this.justPlayed.has(t.bvid)), false, true);
    const result: Track[] = [];
    let last: string = '';
    while (result.length < all.length) {
      const item: Track | undefined = (result.length % 2 === 0 ? this.take(personal, last) : undefined) ??
        this.take(other, last) ?? this.take(personal, last) ?? this.take(alternate, last) ?? this.take(later, last);
      if (!item) {
        break;
      }
      result.push(item);
      last = songKey(item.artist);
    }
    // 只在首屏调整同一发布者的重复项。候选不足时保留原曲，避免把短列表越筛越短。
    const artists: Set<string> = new Set<string>();
    for (let i = 0; i < Math.min(8, result.length); i++) {
      const artist: string = songKey(result[i].artist);
      if (artist && artists.has(artist)) {
        const next: number = result.findIndex((t: Track, index: number): boolean =>
          index > i && !artists.has(songKey(t.artist)) && !seen.has(t.bvid) && !this.justPlayed.has(t.bvid));
        if (next >= 0) {
          result.splice(i, 0, result.splice(next, 1)[0]);
        }
      }
      artists.add(songKey(result[i].artist));
    }
    return result;
  }

  mix(mode: string, related: Track[], pool: Track[], current: string): Track[] {
    const all: Track[] = uniqueSongs(this.familiar.concat(related, pool).filter(isMusicTrack));
    const available: Track[] = all.filter((t: Track): boolean => !this.skipped.has(t.bvid));
    const choices: Track[] = available.length > 1 ? available.filter((t: Track): boolean => t.bvid !== current) : available;
    const known: Track[] = this.sample(choices.filter((t: Track): boolean => this.heard.has(t.bvid)), false);
    const fresh: Track[] = choices.filter((t: Track): boolean => !this.heard.has(t.bvid));
    const relatedIds: Set<string> = new Set<string>(related.map((t: Track): string => t.bvid));
    const similar: Track[] = this.sample(fresh.filter((t: Track): boolean => relatedIds.has(t.bvid)), mode === '新颖');
    const other: Track[] = this.sample(fresh.filter((t: Track): boolean => !relatedIds.has(t.bvid)), mode === '新颖');
    // 新歌优先用已核对音源的音乐中心曲目，穿插相关推荐，数量不足时不放宽过滤。
    const songs: Track[] = other.filter((t: Track): boolean => /^MA\d+$/.test(t.id));
    const videos: Track[] = other.filter((t: Track): boolean => !/^MA\d+$/.test(t.id));
    const result: Track[] = [];
    // 每五首优先取 4、2、0 首熟悉作品。新颖模式有新歌可放时不回填旧歌。
    const familiarSlots: number = mode === '熟悉' ? 4 : (mode === '默认' ? 2 : 0);
    for (let i = 0; i < 30; i++) {
      let next: Track | undefined;
      const last: string = result.length > 0 ? songKey(result[result.length - 1].artist) : '';
      if (i % 5 < familiarSlots) {
        next = this.take(known, last);
      }
      if (!next) {
        if (i % 3 === 2) {
          next = this.take(similar, last);
        }
        next = next ?? this.take(songs, last) ?? this.take(similar, last) ?? this.take(videos, last);
      }
      if (!next && (mode !== '新颖' || fresh.length === 0)) {
        next = this.take(known, last);
      }
      if (!next) {
        break;
      }
      result.push(next);
    }
    return result;
  }
}
