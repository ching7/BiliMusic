import { describe, it, expect } from '@ohos/hypium';
import { buildTrack, Track } from '../../../main/ets/model/MusicModels';
import { PlaySession } from '../../../main/ets/service/PlaySessionStore';
import { MusicRoam } from '../../../main/ets/service/MusicRoam';
import { MomentSong, momentAt, momentMix } from '../../../main/ets/service/MusicMoment';

function song(title: string, id: number): Track {
  return buildTrack({
    id: 't' + id, bvid: 'BV' + id, category: 'MV', title: '《' + title + '》官方MV',
    artist: '歌手' + id, duration: 200
  });
}

export default function musicMomentTest() {
  describe('MusicMoment', () => {
    it('respectsRestWorkAndMidnight', 0, () => {
      expect(momentAt(new Date(2026, 9, 1, 8), 99).name).assertEqual('假日慢醒');
      expect(momentAt(new Date(2026, 9, 10, 8), 99).name).assertEqual('上班路上');
      expect(momentAt(new Date(2026, 9, 11, 17), 99).name).assertEqual('傍晚兜风');
      expect(momentAt(new Date(2026, 9, 11, 0), 99).name).assertEqual('深夜同行');
      expect(momentAt(new Date(2026, 11, 16, 18), 99).season).assertEqual('冬天');
    });
    it('countsMatchingDiaryDaysOnlyOnce', 0, () => {
      const track: Track = song('同行', 9);
      const heard = (days: number, hours: number, ms: number): PlaySession => {
        const date: Date = new Date();
        date.setDate(date.getDate() - days);
        date.setHours(date.getHours() + hours);
        return { trackId: track.id, title: track.title, artist: track.artist, upMid: '', bvid: track.bvid,
          coverUrl: '', category: 'MV', startedAt: date.getTime(), ms: ms, completed: false, durationMs: 200000 };
      };
      const sessions: PlaySession[] = [heard(40, 0, 90000), heard(4, 12, 90000), heard(3, 0, 8000),
        heard(2, 0, 90000), heard(2, 0, 90000)];
      expect(new MusicRoam([], [], sessions).timePreference(track)).assertEqual(0);
      sessions.push(heard(1, 0, 90000));
      const profile: MusicRoam = new MusicRoam([], [], sessions);
      expect(profile.timePreference(track)).assertEqual(0.5);
      const other: Track = song('另一首', 10);
      expect(profile.timePreference(other)).assertEqual(0);
      other.artist = track.artist;
      expect(profile.timePreference(other)).assertEqual(0.25);
    });
    it('limitsHolidayMusic', 0, () => {
      expect(momentAt(new Date(2027, 1, 5, 17), -1).name).assertEqual('除夕团圆');
      expect(momentAt(new Date(2027, 1, 6, 23), 0).festivalCount).assertEqual(2);
      expect(momentAt(new Date(2027, 1, 11, 8), 5).festivalCount).assertEqual(0);
      const pool: Track[] = [];
      for (let i = 0; i < 12; i++) {
        pool.push(song('圣诞' + i, i), song('听歌' + i, 20 + i));
      }
      const mix = momentMix(momentAt(new Date(2026, 11, 24, 18), 99), new MusicRoam([], [], []), pool, '', []);
      expect(mix.filter((s: MomentSong): boolean => s.reason === '圣诞').length).assertEqual(4);
      expect(mix.length).assertEqual(10);
    });
    it('selectsWeatherSeasonAndFamiliarSongsWithoutDuplicates', 0, () => {
      const profile = new MusicRoam([song('最爱', 1), song('常听', 2), song('熟歌', 3)], [], []);
      const names: string[] = ['日落', '回家', '黄昏', '黄昏', '晚风', '下雨天', '冬天', '新歌甲', '新歌乙', '访谈', '圣诞', '网盘资源包'];
      const pool: Track[] = names.map((name: string, index: number): Track => song(name, index + 10));
      const mix = momentMix(momentAt(new Date(2026, 11, 16, 17), 99, '雨'), profile, pool, 'BV10', []);
      expect(mix.length).assertEqual(10);
      expect(mix.filter((s: MomentSong): boolean => s.reason === '熟悉的歌').length).assertEqual(3);
      expect(mix.filter((s: MomentSong): boolean => s.track.title.includes('黄昏')).length).assertEqual(1);
      expect(mix.some((s: MomentSong): boolean => s.track.title.includes('冬天') && s.reason === '应景')).assertTrue();
      expect(mix.some((s: MomentSong): boolean => s.reason === '天气 · 雨')).assertTrue();
      expect(mix.some((s: MomentSong): boolean => /日落|访谈|圣诞|网盘/.test(s.track.title))).assertFalse();
    });
  });
}
