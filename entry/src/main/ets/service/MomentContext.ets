import { common, abilityAccessCtrl, Permissions } from '@kit.AbilityKit';
import { i18n } from '@kit.LocalizationKit';
import { geoLocationManager } from '@kit.LocationKit';
import { weatherService } from '@kit.WeatherServiceKit';
import { http } from '@kit.NetworkKit';
import { hasNetwork } from '../utils/NetworkUtil';

const APPROXIMATE: Permissions = 'ohos.permission.APPROXIMATELY_LOCATION';
const CITIES: Record<string, weatherService.Location> = {
  '北京': { latitude: 39.90, longitude: 116.41 },
  '上海': { latitude: 31.23, longitude: 121.47 },
  '广州': { latitude: 23.13, longitude: 113.26 },
  '深圳': { latitude: 22.54, longitude: 114.06 },
  '合肥': { latitude: 31.82, longitude: 117.23 },
  '杭州': { latitude: 30.27, longitude: 120.16 }
};
const cityNames: string[] = Object.keys(CITIES);
export interface WeatherNow {
  topic: string;
  label: string;
  source: string;
  expires: number;
}

let checkedDay: number = 0;
let gap: number = 99;

// 按当地民用日期计算，不以两个本地午夜的毫秒差跨夏令时。仅在春节窗口检查农历。
export function springGap(date: Date): number {
  if (date.getMonth() > 1) {
    return 99;
  }
  const y: number = date.getFullYear();
  const day: number = Date.UTC(y, date.getMonth(), date.getDate());
  if (checkedDay === day) {
    return gap;
  }
  checkedDay = day;
  gap = 99;
  try {
    const calendar: i18n.Calendar = i18n.getCalendar('zh-CN', 'chinese');
    calendar.setTimeZone('Asia/Shanghai');
    for (let d = -4; d <= 7; d++) {
      calendar.setTime(new Date(day + d * 86400000 + 4 * 3600000));
      if (calendar.get('month') === 0 && calendar.get('date') === 1 && !calendar.get('is_leap_month')) {
        gap = -d;
        break;
      }
    }
  } catch (e) {
    console.warn('Chinese calendar unavailable');
  }
  // 香港天文台公历农历对照表。不同系统 ICU 版本在朔日临近午夜时可能相差一天。
  const dates: Record<string, number> = {
    '2026': Date.UTC(2026, 1, 17), '2027': Date.UTC(2027, 1, 6), '2028': Date.UTC(2028, 0, 26)
  };
  const verified: number = dates[String(y)];
  if (verified && gap !== (day - verified) / 86400000) {
    gap = (day - verified) / 86400000;
  }
  return gap;
}

export function locationAllowed(context: common.Context): boolean {
  try {
    return abilityAccessCtrl.createAtManager().checkAccessTokenSync(context.applicationInfo.accessTokenId,
      APPROXIMATE) === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED;
  } catch (e) {
    return false;
  }
}

export async function requestApproximate(context: common.Context): Promise<boolean> {
  try {
    if (!locationAllowed(context)) {
      await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context, [APPROXIMATE]);
    }
    return locationAllowed(context);
  } catch (e) {
    return false;
  }
}

function weatherTopic(type: number, description: string): string {
  if (/雪|冰/.test(description) || (type >= 19 && type <= 25) || [29, 43, 44, 52, 53, 54, 55, 62, 63, 64].includes(type)) {
    return '雪';
  }
  if (/雨|雷/.test(description) || (type >= 12 && type <= 18) || (type >= 39 && type <= 42) ||
    (type >= 45 && type <= 51) || (type >= 57 && type <= 61) || type === 26) {
    return '雨';
  }
  if (/雾|霾|沙尘/.test(description) || type === 11 || type === 68) {
    return '雾';
  }
  if (type === 32 || description.includes('风')) {
    return '风';
  }
  if (description === '阴' || description === '阴天') {
    return '阴';
  }
  if (/多云|阴|云量/.test(description)) {
    return '多云';
  }
  if (description.includes('晴') || [1, 2, 3, 33, 34].includes(type)) {
    return '晴';
  }
  return [4, 5, 6, 7, 8, 35, 36, 37, 38].includes(type) ? '多云' : '';
}

// 坐标只交给系统天气与逆地理编码。备用源只接收城市名。
export async function currentWeather(context: common.Context, active: () => boolean): Promise<WeatherNow> {
  if (!active() || !locationAllowed(context) || !hasNetwork() || !canIUse('SystemCapability.Location.Location.Core')) {
    throw new Error('天气暂不可用');
  }
  let fix: geoLocationManager.Location;
  try {
    fix = await geoLocationManager.getCurrentLocation({ timeoutMs: 6000 });
  } catch (e) {
    throw new Error('定位暂不可用');
  }
  if (!active() || !locationAllowed(context)) {
    throw new Error('定位已取消');
  }
  const point: weatherService.Location = {
    latitude: Math.round(fix.latitude * 10) / 10, longitude: Math.round(fix.longitude * 10) / 10
  };
  if (canIUse('SystemCapability.Weather.Core')) {
    let timer: number = -1;
    try {
      return await Promise.race<WeatherNow>([systemWeather(context, point),
        new Promise<WeatherNow>((_resolve, reject): void => {
          timer = setTimeout((): void => reject(new Error('天气查询超时')), 3500);
        })]);
    } catch (e) {
      // 系统服务未开通、超时或结果过期，按城市名查国内实况。
    } finally {
      clearTimeout(timer);
    }
  }
  if (!active() || !locationAllowed(context)) {
    throw new Error('定位已取消');
  }
  const city: string = await cityName(point);
  if (!city || !active() || !locationAllowed(context)) {
    throw new Error('无法确定所在城市');
  }
  return cityWeather(city);
}

interface CityReport {
  code: number;
  source: string;
  location: Record<string, string>;
  current: CityObservation;
}

interface CityObservation {
  temperature: number;
  weather: string;
  updated_at: string;
}

// 中国天气返回北京时间，格式为 “12月16日(星期三) 17:30”。跨年取最近的有效观测。
export function reportExpiry(stamp: string, now: number): number {
  const match: RegExpMatchArray | null = stamp.match(/(\d{1,2})月(\d{1,2})日.*?(\d{1,2}):(\d{2})/);
  if (!match) {
    return 0;
  }
  const year: number = new Date(now + 28800000).getUTCFullYear();
  for (let y = year; y >= year - 1; y--) {
    const time: number = Date.UTC(y, Number(match[1]) - 1, Number(match[2]), Number(match[3]) - 8, Number(match[4]));
    const local: Date = new Date(time + 28800000);
    if (local.getUTCMonth() + 1 !== Number(match[1]) || local.getUTCDate() !== Number(match[2]) ||
      Number(match[3]) > 23 || Number(match[4]) > 59) {
      return 0;
    }
    if (time <= now + 300000 && now < time + 7200000) {
      return Math.min(now + 1800000, time + 7200000);
    }
  }
  return 0;
}

async function cityName(point: weatherService.Location): Promise<string> {
  if (canIUse('SystemCapability.Location.Location.Geocoder')) {
    try {
      const addresses: geoLocationManager.GeoAddress[] = await geoLocationManager.getAddressesFromLocation({
        latitude: point.latitude, longitude: point.longitude, locale: 'zh-CN', maxItems: 1
      });
      const place: geoLocationManager.GeoAddress = addresses[0];
      if (place && (!place.countryCode || place.countryCode === 'CN')) {
        const province: string = place.administrativeArea ?? '';
        const name: string = /^(北京|上海|天津|重庆)市?$/.test(province) ? province :
          place.locality || place.subAdministrativeArea || '';
        if (/^[\u4e00-\u9fff]{2,12}市?$/.test(name) && !/[县区镇乡村街道路省]$/.test(name)) {
          return name.replace(/市$/, '');
        }
      }
    } catch (e) {
      // 逆地理编码不可用时只接受接近已知市中心的位置。
    }
  }
  return cityNames.find((city: string): boolean => Math.abs(point.latitude - CITIES[city].latitude) < 0.2 &&
    Math.abs(point.longitude - CITIES[city].longitude) < 0.2) ?? '';
}

async function cityWeather(city: string): Promise<WeatherNow> {
  const request: http.HttpRequest = http.createHttp();
  try {
    // 独立请求，与 B 站 Cookie、请求头和用户标识隔离。
    const response: http.HttpResponse = await request.request(
      'https://api.vsaa.cn/api/weather/index.php?city=' + encodeURIComponent(city) + '&type=zgtq&days=1', {
        method: http.RequestMethod.GET, usingCache: false, connectTimeout: 3000, readTimeout: 4000,
        expectDataType: http.HttpDataType.STRING
      });
    if (response.responseCode === 200 && typeof response.result === 'string') {
      const data: CityReport = JSON.parse(response.result) as CityReport;
      const report = data.current;
      if (data.code === 200 && data.source === 'zgtq' && data.location?.name?.replace(/市$/, '') === city &&
        report?.weather && Number.isFinite(report.temperature) && Math.abs(report.temperature) < 80) {
        const expires: number = reportExpiry(report.updated_at, Date.now());
        if (expires > 0) {
          return {
            topic: weatherTopic(0, report.weather),
            label: report.weather + ' ' + Math.round(report.temperature) + '°C',
            source: city + ' · 中国天气（万象数据）', expires
          };
        }
      }
    }
  } catch (e) {
    // 不记录返回体、城市或坐标。
  } finally {
    request.destroy();
  }
  throw new Error('没有可用的城市实况');
}

async function systemWeather(context: common.Context, point: weatherService.Location): Promise<WeatherNow> {
  const response: weatherService.Weather = await weatherService.getWeatherWithContext(context, {
    location: point, limitedDatasets: [weatherService.Dataset.CURRENT]
  });
  const now: weatherService.CurrentWeather | undefined = response.current;
  if (!now || !Number.isFinite(now.temperature) || !(now.expirationTime.getTime() > Date.now())) {
    throw new Error('没有有效的天气数据');
  }
  const description: string = now.condition.description;
  const source: string = response.attributions.map((item: weatherService.WeatherAttribution): string =>
    item.serviceName).join('、');
  return {
    topic: weatherTopic(now.condition.type, description),
    label: description + ' ' + Math.round(now.temperature) + '°C',
    source: source || '华为天气',
    expires: Math.min(now.expirationTime.getTime(), Date.now() + 1800000)
  };
}
