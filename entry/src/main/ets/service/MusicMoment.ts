import { Track } from '../model/MusicModels';
import { MusicRoam } from './MusicRoam';

export interface Moment {
  key: string;
  name: string;
  season: string;
  weather: string;
  festival: string;
  festivalCount: number;
  terms: string[];
  color: string;
}

export interface MomentSong {
  track: Track;
  reason: string;
}

const SEASONS: string[] = ['春天', '夏天', '秋天', '冬天'];
const NAMES: string[] = ['清晨醒来', '上班路上', '上午专注', '午间小憩', '下午提神', '下班路上', '夜色渐浓', '深夜同行'];
const REST: string[] = ['清晨醒来', '假日慢醒', '自在时光', '午间小憩', '午后散步', '傍晚兜风', '夜色渐浓', '深夜同行'];
const THEMES: string[][] = [
  ['清晨', '晨光', '日出', '早安'], ['出发', '奔跑', '梦想', '向前', '阳光', '倔强'],
  ['钢琴', '纯音乐', '轻音乐', '指弹'], ['午后', '微风', '慵懒', '民谣', '咖啡'],
  ['快乐', '摇滚', '热爱', '青春'], ['日落', '回家', '黄昏', '晚风', '夕阳', '归途'],
  ['夜晚', '星空', '月亮', '夜空', '晚风'], ['晚安', '夜曲', '深夜', '安静', '月光', '星辰']
];
const TOPICS: Record<string, string[]> = {
  '春天': ['春天', '春风', '春日', '樱花'], '夏天': ['夏天', '夏日', '盛夏', '蝉鸣'],
  '秋天': ['秋天', '枫叶', '秋日', '秋风'], '冬天': ['冬天', '冬日', '暖暖', '初雪'],
  '阴': ['阴天', '乌云', '天灰', '云层'],
  '晴': ['晴天', '阳光', '太阳', '蓝天'], '多云': ['云朵', '阴天', '彩云', '多云'],
  '雨': ['雨天', '雨夜', '下雨', '雨季', '雨后', '雨中'], '雪': ['下雪', '雪花', '初雪', '飘雪'],
  '雾': ['迷雾', '雾里', '大雾', '雾中'], '风': ['风吹', '微风', '起风', '大风'],
  '春节': ['新年', '春节', '过年', '恭喜', '贺岁', '拜年', '除夕', '团圆'],
  '圣诞': ['圣诞', 'christmas', 'xmas', '平安夜', 'jingle bells']
};

function restDay(date: Date, md: number): boolean {
  // 国办发明电〔2025〕7号。未收录年份按周末判断，允许用户当天覆盖。
  if (date.getFullYear() === 2026) {
    if ([104, 214, 228, 509, 920, 1010].includes(md)) {
      return false;
    }
    if (md <= 103 || (md >= 215 && md <= 223) || (md >= 404 && md <= 406) ||
      (md >= 501 && md <= 505) || (md >= 619 && md <= 621) ||
      (md >= 925 && md <= 927) || (md >= 1001 && md <= 1007)) {
      return true;
    }
  }
  return date.getDay() === 0 || date.getDay() === 6;
}

export function momentAt(date: Date, springGap: number, weather: string = ''): Moment {
  const year: number = date.getFullYear();
  const md: number = (date.getMonth() + 1) * 100 + date.getDate();
  const day: string = String(year * 10000 + md);
  const off: boolean = restDay(date, md);
  const hour: number = date.getHours();
  const slot: number = hour < 5 ? 7 : [7, 10, 12, 14, 17, 20, 23, 24].findIndex((end: number): boolean => hour < end);
  const season: string = SEASONS[Math.floor(((date.getMonth() + 10) % 12) / 3)];
  const spring: boolean = springGap >= -7 && springGap <= 4;
  const festival: string = spring ? '春节' : (md >= 1218 && md <= 1225 ? '圣诞' : '');
  const peak: boolean = spring ? springGap >= -1 : md >= 1224;
  const count: number = !festival ? 0 : (peak && slot !== 7 ? 4 : 2);
  let name: string = off ? REST[slot] : NAMES[slot];
  let terms: string[] = THEMES[slot];
  if (off && [1, 2, 4, 5].includes(slot)) {
    terms = slot === 5 ? ['兜风', '日落', '晚风', '黄昏'] : ['假日', '周末', '旅行', '散步', '自由'];
  }
  if (spring && peak && slot !== 7) {
    name = springGap === -1 ? '除夕团圆' : '春节团圆';
    terms = ['家乡', '故乡', '回家', '温暖'];
  } else if (count) {
    if (slot === 7) {
      name = festival + '夜行';
    } else if (spring) {
      name = slot === 1 || slot === 5 ? '返乡路上' : '春节将近';
    } else {
      name = (!off && slot === 5 ? '下班 · ' : '') + (peak ? '圣诞时光' : '圣诞将近');
    }
  }
  const key: string = [day, String(slot), off ? '休' : '班', weather, String(count)].join('/');
  const color: string = slot === 7 ? '#352F59' : count ? (spring ? '#A62D36' : '#21665C') :
    weather === '雨' || weather === '雾' ? '#375676' : slot === 5 ? '#AC5846' :
    slot < 2 ? '#277060' : slot < 5 ? '#196B81' : '#445C92';
  return { key, name, season, weather, festival, festivalCount: count, terms, color };
}

export function momentTopics(scene: Moment): string[][] {
  const groups: string[][] = [scene.terms, TOPICS[scene.season]];
  if (scene.weather && TOPICS[scene.weather]) {
    groups.push(TOPICS[scene.weather]);
  }
  if (scene.festivalCount) {
    groups.push(TOPICS[scene.festival]);
  }
  return groups;
}

function matches(track: Track, terms: string[]): boolean {
  const title: string = track.title.normalize('NFKC').toLowerCase();
  return terms.some((word: string): boolean => title.includes(word));
}

function titleKey(t: Track): string {
  const bracket: RegExpMatchArray | null = t.title.match(/[《「]([^》」]+)[》」]/);
  const title: string = bracket ? bracket[1] : t.title;
  return title.toLowerCase().replace(/【[^】]*】|\[[^\]]*\]|官方|高清|无损|mv|official|music video|[\s·-]/gi, '') || t.id;
}

// 先分配稀缺场景，最后补空位。无论命中哪个词，都要先通过完整歌曲和跳过记录检查。
export function momentMix(scene: Moment, profile: MusicRoam, pool: Track[], current: string,
  previous: string[]): MomentSong[] {
  const candidates: Track[] = profile.momentCandidates(pool, current);
  const groups: string[][] = momentTopics(scene);
  const used: Set<string> = new Set<string>();
  const result: MomentSong[] = [];
  const seenThemes: Set<string> = new Set<string>();
  const themeWords: string[] = scene.terms.concat(TOPICS[scene.season], TOPICS[scene.weather] ?? []);
  const holiday: Track[] = candidates.filter((t: Track): boolean =>
    scene.festivalCount > 0 && matches(t, TOPICS[scene.festival]));
  const ordinary: Track[] = candidates.filter((t: Track): boolean =>
    !matches(t, TOPICS['春节']) && !matches(t, TOPICS['圣诞']));
  const general: Track[] = ordinary.filter((t: Track): boolean => !matches(t, themeWords));
  const fresh: Track[] = general.filter((t: Track): boolean => !profile.knows(t));
  const known: Track[] = general.filter((t: Track): boolean => profile.knows(t));
  const time: Track[] = ordinary.filter((t: Track): boolean => matches(t, groups[0]));
  const season: Track[] = ordinary.filter((t: Track): boolean => matches(t, groups[1]));
  const weather: Track[] = scene.weather && TOPICS[scene.weather] ? ordinary.filter((t: Track): boolean => matches(t, groups[2])) : [];
  const take = (list: Track[], reason: string): boolean => {
    const last: string = result.length ? result[result.length - 1].track.artist : '';
    let best: number = -Infinity;
    let pick: Track | undefined;
    for (let index = 0; index < list.length; index++) {
      const t: Track = list[index];
      if (used.has(titleKey(t)) || themeWords.some((term: string): boolean =>
        seenThemes.has(term) && t.title.includes(term))) {
        continue;
      }
      const score: number = profile.timePreference(t) + 2 / (index + 1) + (previous.includes(t.bvid) ? -10 : 0) + (last && t.artist === last ? -4 : 0) +
        (/官方MV|official (music )?video/i.test(t.title) ? 3 : /官方音源|official audio/i.test(t.title) ? 2 : 0) +
        (t.category === 'MV' ? 1 : 0) + Math.min(1, Math.log10(1 + (t.playCount || 0) + 8 * (t.favoriteCount || 0)) / 8);
      if (score > best) {
        best = score;
        pick = t;
      }
    }
    if (!pick) {
      return false;
    }
    used.add(titleKey(pick));
    for (const term of themeWords) {
      if (pick.title.includes(term)) {
        seenThemes.add(term);
      }
    }
    result.push({ track: pick, reason });
    return true;
  };
  const festive: number[] = scene.festivalCount === 4 ? [0, 3, 6, 9] : scene.festivalCount ? [2, 7] : [];
  for (let i = 0; i < 10; i++) {
    if (festive.includes(i) && result[result.length - 1]?.reason !== scene.festival && take(holiday, scene.festival)) {
      continue;
    }
    if ([1, 4, 8].includes(i) && take(known, '熟悉的歌')) {
      continue;
    }
    if (i === 5 && take(season, '应景')) {
      continue;
    }
    if (i === (scene.festivalCount === 4 ? 2 : 3) && take(weather, '天气 · ' + scene.weather)) {
      continue;
    }
    if (!scene.festivalCount && [6, 9].includes(i) && take(fresh, '新发现')) {
      continue;
    }
    if (!take(time, scene.name) && !take(fresh, '新发现') && !take(known, '熟悉的歌')) {
      if (i > 5 && !take(season, '应景')) {
        take(weather, '天气 · ' + scene.weather);
      }
    }
  }
  return result;
}
