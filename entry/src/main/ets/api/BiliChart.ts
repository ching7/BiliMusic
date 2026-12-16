import { SearchResponse, SearchResultItem, MusicCenterItem, MusicCenterRelatedArchive, getMusicComprehensiveRank, getNewMusic, searchVideo } from './BilibiliApi';
import { Track, buildTrack } from '../model/MusicModels';
import { ExternalSong, ExternalPlaylist, mapSearchResultToTrack } from '../service/PlaylistImporter';
import { isCenterSong, isMusicTrack, uniqueSongs } from '../service/MusicRoam';
import { toHttpsUrl } from '../utils/TextUtil';

// 主题榜的标题也用作音乐区检索词。综合榜和新歌榜保留音乐中心原顺序。
export const chartPairs: Record<string, string[]> = {
  '全部': ['音乐综合榜', '音乐新歌榜'],
  '榜单': ['原创音乐榜', '热门翻唱榜'],
  '华语': ['华语金曲榜', '华语新歌榜'],
  '韩语': ['韩国数字周榜', '全球 K-pop 周榜'],
  '日语': ['日语歌曲榜', '动漫歌曲榜'],
  '欧美': ['欧美金曲榜', '欧美新歌榜'],
  '粤语': ['粤语经典榜', '粤语翻唱榜'],
  '流行': ['流行歌曲榜', '流行现场榜'],
  '摇滚': ['摇滚乐队榜', '摇滚现场榜'],
  '民谣': ['民谣歌曲榜', '民谣吉他榜'],
  '电子': ['电子音乐榜', '电子舞曲榜'],
  '说唱': ['中文说唱榜', '欧美说唱榜'],
  '古风': ['古风歌曲榜', '国风戏腔榜'],
  '轻音乐': ['钢琴曲榜', '纯音乐榜'],
  '运动': ['跑步音乐榜', '健身音乐榜'],
  '学习': ['学习音乐榜', '专注钢琴曲榜'],
  '治愈': ['治愈歌曲榜', '治愈纯音乐榜'],
  '夜晚': ['深夜歌曲榜', '晚安歌曲榜']
};

/**
 * 音乐中心：线上是下划线字段（music_title / music_id / related_archive），驼峰仅作兜底。
 *
 * ⚠️ **不要把 cid 传下去**：音乐中心的 `related_archive.cid` 是**音频 cid**，
 * 不属于该 bvid 的视频分 P（实测：BV1kQhz6fEMZ 的 pages[0].cid=42091416602，
 * 但 related_archive.cid=117309800781135 → playurl 返回 -404「啥都木有」）。
 * 传这个 cid 会让音乐中心所有条目解析不出音源 —— 用户看到的就是
 * 「点了歌，封面歌名都换了，放出来的还是上一首」。播放侧会用 view 返回的真实 cid。
 */
function mapMusicCenter(x: MusicCenterItem): Track {
  const related: MusicCenterRelatedArchive | undefined = x.related_archive ?? x.relatedArchive;
  const playable: string = related?.bvid || x.bvid;
  let title: string = (x.music_title ?? x.musicTitle ?? '').trim();
  if (title.length === 0) {
    title = related?.title ?? x.album ?? '';
  }
  const coverUrl: string = pickMusicCenterCover(x, related);
  return buildTrack({
    id: (x.music_id ?? x.musicId ?? '') || playable,
    bvid: playable,
    category: related?.fname,
    aid: related?.aid ?? x.aid,
    title: title,
    artist: x.author ?? '',
    // 音乐中心结构里**没有 mid**（只有 author 字符串）→ 这里留空，
    // 「进 UP 主主页」会退回用 bvid 走 getVideoDetail 换 owner.mid（带 viewCache）。
    upMid: '',
    coverUrl: coverUrl,
    // 音乐中心**自带时长**（在 `related_archive.duration`，单位秒，实测 140）。
    // 缺了它列表条目 duration=0，连带歌词匹配的「时长加分」也拿不到
    // （见 PlayerPage 的信息键注释）。
    duration: related?.duration ?? 0
  });
}

/**
 * 音乐中心的封面取值链：**专辑图优先，视频截图兜底**。
 *
 * 实测同一个条目会带**两张完全不同的图**（这不是异常，是接口设计）：
 *   · `cover`            → 专辑封面 `…/bfs/station_src/music_metadata/xxx.jpg`（约 33KB）
 *   · `related_archive.cover` → 承载视频的截图 `…/bfs/archive/xxx.jpg`（约 574KB）
 * 播放侧的合并规则是「列表侧优先」，所以这里选哪张，播放页就会显示哪张。
 * 一旦这里和播放侧不一致，用户看到的就是「播放页的图和列表里不是同一张」。
 * 因此两处必须走同一条链：专辑图 → 视频图。
 */
function pickMusicCenterCover(x: MusicCenterItem, related: MusicCenterRelatedArchive | undefined): string {
  const album: string = x.cover ?? '';
  if (album.length > 0) {
    return toHttpsUrl(album);
  }
  const video: string = related ? (related.cover ?? '') : '';
  return toHttpsUrl(video);
}

/**
 * 音乐中心列表映射 + 可播性过滤。
 * 没有 bvid 的条目（纯音频卡片）在播放侧必然解析失败，放进来就是一行
 * 「点了没反应 / 信息换了歌没换」的坏条目，这里直接拦掉并记账。
 */
export function mapMusicCenterList(list: MusicCenterItem[]): Track[] {
  const out: Track[] = [];
  for (let i = 0; i < list.length; i++) {
    if (!isCenterSong(list[i])) {
      continue;
    }
    const t: Track = mapMusicCenter(list[i]);
    if (t.bvid.length > 0 && t.bvid.indexOf('BV') === 0) {
      out.push(t);
    } else {
      console.error(`music center item without playable bvid: ${t.id} / ${t.title}`);
    }
  }
  return out;
}


async function topicTracks(keyword: string): Promise<Track[]> {
  const tracks: Track[] = [];
  // 音乐区检索只取两页以内的单曲，排除合集、长视频及无 BV 的条目。
  for (let page = 1; page <= 2; page++) {
    let response: SearchResponse;
    try {
      response = await searchVideo(keyword, page, 50, true);
    } catch (e) {
      if (tracks.length === 0) {
        throw e;
      }
      break;
    }
    const items: SearchResultItem[] = response.result ?? [];
    for (const item of items) {
      const track: Track = mapSearchResultToTrack(item);
      if (isMusicTrack(track) && track.playCount > 0) {
        tracks.push(track);
      }
    }
    if (tracks.length >= 15 || !items.length || response.numPages <= page) {
      break;
    }
  }
  return uniqueSongs(tracks).sort((x: Track, y: Track): number => y.playCount - x.playCount).slice(0, 30);
}

export async function fetchBiliChart(name: string): Promise<ExternalPlaylist> {
  const center: boolean = chartPairs['全部'].includes(name);
  let tracks: Track[];
  if (center) {
    const list: MusicCenterItem[] = name === chartPairs['全部'][0] ?
      await getMusicComprehensiveRank(50, 1) : await getNewMusic();
    tracks = uniqueSongs(mapMusicCenterList(list));
  } else {
    tracks = await topicTracks(name.slice(0, -1));
  }
  if (!tracks.length) {
    throw new Error('没有符合条件的 B 站单曲');
  }
  const songs: ExternalSong[] = tracks.map((t: Track, index: number): ExternalSong => {
    // 主题榜常有较长的投稿文案，在列表中优先显示书名号内的单曲名。原投稿保留在 track 中。
    const song: RegExpMatchArray | null = center ? null : t.title.match(/^[^《》]*《([^《》]+)》[^《》]*$/);
    const title: string = song && !/声生不息|歌手20\d\d|中国好声音|我是歌手|第.+季/.test(song[1]) ?
      song[1].trim() || t.title : t.title;
    return { title: title, artist: t.artist, durationSec: t.duration, track: t, rank: index + 1 };
  });
  return {
    name: name, songs: songs, coverUrl: tracks[0].coverUrl,
    sourceLabel: center ? 'B站音乐中心' : 'B站搜索结果 · 按播放量'
  };
}
