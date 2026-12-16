import http from '@ohos.net.http';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import { HttpUtil } from '../utils/HttpUtil';
import { ExternalPlaylist, ExternalSong } from '../service/PlaylistImporter';

const ORIGIN: string = 'https://circlechart.kr';
export const DIGITAL_WEEK: string = 'circle-digital';
export const KPOP_WEEK: string = 'circle-kpop';

// 每个周榜只存期号、榜位、歌名和歌手，不存音频或外部封面。
export interface CachedWeek {
  expires: number;
  chart: ExternalPlaylist;
}
const weeksById: Map<string, CachedWeek> = new Map<string, CachedWeek>();

interface ChartWeek {
  TimeKey?: string;
  WeekStart?: string;
}

interface ChartSong {
  Rank?: string;
  SERVICE_RANKING?: string;
  Title?: string;
  SONG_NAME?: string;
  Artist?: string;
  ARTIST_NAME?: string;
}

interface ChartResponse<T> {
  ResultStatus?: string;
  List?: Record<string, T>;
}

async function circleRows<T>(path: string, body: string, page: string): Promise<Record<string, T>> {
  const result: ChartResponse<T> = await HttpUtil.requestJson<ChartResponse<T>>(ORIGIN + '/data/api/' + path, {
    method: http.RequestMethod.POST,
    skipCookie: true,
    skipReferer: true,
    headers: { 'Referer': ORIGIN + page, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body
  });
  if (result.ResultStatus !== 'OK' || !result.List || !result.List['0']) {
    throw new Error('Circle Chart 暂无榜单数据');
  }
  return result.List;
}

// 两个周榜使用不同的期号，以官网各自公布的最新一期为准。
async function downloadWeek(id: string): Promise<ExternalPlaylist> {
  const kpop: boolean = id === KPOP_WEEK;
  const kind: string = kpop ? 'global' : 'onoff';
  const page: string = kpop ? '/page_chart/global.circle?termGbn=week' :
    '/page_chart/onoff.circle?serviceGbn=ALL&termGbn=week';
  const term: string = kpop ? 'termGbn=week' : 'termGbn=week&yearTime=3';
  const weeks: Record<string, ChartWeek> = await circleRows<ChartWeek>('chart_func/' + kind + '/datelist', term, page);
  const week: ChartWeek = weeks['0'];
  const date: string = (kpop ? week.WeekStart : week.TimeKey) ?? '';
  if (!(kpop ? /^\d{8}$/ : /^\d{6}$/).test(date)) {
    throw new Error('Circle Chart 期号无效');
  }
  const body: string = kpop ? term + '&yyyymmdd=' + date :
    term + '&nationGbn=T&serviceGbn=ALL&hitYear=' + date.slice(0, 4) + '&targetTime=' + date.slice(4) +
    '&curUrl=' + encodeURIComponent('circlechart.kr' + page);
  const rows: Record<string, ChartSong> = await circleRows<ChartSong>('chart/' + kind, body, page);
  const songs: ExternalSong[] = [];
  // List 是数字字符串作键的对象，按榜位排序并保留同名不同榜位的作品。
  for (const key of Object.keys(rows)) {
    const row: ChartSong = rows[key];
    const rank: number = Number(row.Rank ?? row.SERVICE_RANKING);
    const title: string = (row.Title ?? row.SONG_NAME ?? '').trim();
    const artist: string = (row.Artist ?? row.ARTIST_NAME ?? '').trim();
    if (!Number.isInteger(rank) || rank <= 0 || !title || !artist) {
      continue;
    }
    songs.push({ title: title, artist: artist, durationSec: 0, rank: rank });
  }
  if (!songs.length) {
    throw new Error('Circle Chart 没有可用曲目');
  }
  songs.sort((a: ExternalSong, b: ExternalSong): number => (a.rank ?? 0) - (b.rank ?? 0));
  const period: string = kpop ? date.slice(0, 4) + '.' + date.slice(4, 6) + '.' + date.slice(6) + ' 起' :
    date.slice(0, 4) + ' 第' + Number(date.slice(4)) + '周';
  const chart: ExternalPlaylist = {
    name: kpop ? '全球 K-pop 周榜' : '韩国数字周榜',
    coverUrl: '',
    songs: songs,
    sourceLabel: 'Circle Chart · ' + period
  };
  return chart;
}

// 先用本机上次成功更新的版本，首次打开使用随包的官方周榜。国外站点只负责更新。
export async function localWeek(id: string, context: common.Context): Promise<CachedWeek> {
  const found: CachedWeek | undefined = weeksById.get(id);
  if (found) {
    return found;
  }
  const data: Uint8Array = await context.resourceManager.getRawFileContent(id + '.json');
  let week: CachedWeek = JSON.parse(util.TextDecoder.create('utf-8').decode(data)) as CachedWeek;
  try {
    const raw: string = await fs.readText(context.cacheDir + '/' + id + '.json');
    const saved: CachedWeek = JSON.parse(raw) as CachedWeek;
    if (saved.expires > week.expires && Array.isArray(saved.chart.songs) && saved.chart.songs.length > 0) {
      week = saved;
    }
  } catch (e) {
    // 首次使用或系统清理缓存后继续用随包榜单。
  }
  weeksById.set(id, week);
  return week;
}

export async function refreshWeek(id: string, context: common.Context): Promise<ExternalPlaylist> {
  const chart: ExternalPlaylist = await downloadWeek(id);
  const entry: CachedWeek = { chart: chart, expires: Date.now() + 6 * 3600000 };
  const path: string = context.cacheDir + '/' + id + '.json';
  weeksById.set(id, entry);
  try {
    const file: fs.File = await fs.open(path + '.tmp', fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      await fs.write(file.fd, JSON.stringify(entry));
    } finally {
      await fs.close(file);
    }
    await fs.rename(path + '.tmp', path);
  } catch (e) {
    console.warn('Circle Chart cache write failed');
  }
  return chart;
}
