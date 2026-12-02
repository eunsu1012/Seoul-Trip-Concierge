/**
 * Seoul Trip Concierge - Step 1: Public API connection test
 * ---------------------------------------------------------
 * 1) Sheets 메뉴 [확장 프로그램] > [Apps Script]에 이 코드를 붙여넣기
 * 2) [프로젝트 설정] > [스크립트 속성]에 SERVICE_KEY 추가 (공공데이터포털 "Decoding" 키)
 * 3) setupSheets() 실행 -> testTour() / testWeather() / testAir() 순서로 실행
 * 4) [실행 로그]와 시트에 데이터가 들어왔는지 확인
 */

// ===== 설정 =====
const CONFIG = {
  // 한국관광공사 영문 관광정보서비스 (EngService2)
  TOUR_URL: 'https://apis.data.go.kr/B551011/EngService2/areaBasedList2',
  // 기상청 단기예보 조회서비스
  WEATHER_URL: 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst',
  // 한국환경공단 에어코리아 대기오염정보 - 시도별 실시간 측정정보 조회
  AIR_URL: 'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty',
  AIR_SIDO: '서울',
  AREA_CODE: '1',          // TourAPI 지역코드 (1 = Seoul)
  CITY_LAT: 37.5665,       // 서울시청 좌표 (날씨 테스트용)
  CITY_LNG: 126.9780,
  MAX_RETRY: 3
};

// TourAPI 영문 contentTypeId -> 실내 여부 (78 문화시설, 79 쇼핑, 82 음식점은 실내로 분류)
const INDOOR_TYPES = ['78', '79', '82'];

const SHEETS = {
  places: ['contentid', 'title', 'area', 'contenttypeid', 'addr', 'lat', 'lng', 'is_indoor', 'image_url', 'updated_at'],
  weather: ['fcst_date', 'fcst_time', 'nx', 'ny', 'temp', 'pop', 'sky', 'pty', 'updated_at'],
  air_quality: ['station', 'pm10', 'pm25', 'o3', 'pm25_grade', 'data_time', 'updated_at'],
  requests_log: ['timestamp', 'user_query', 'area', 'days', 'response_time_ms', 'status'],
  error_log: ['timestamp', 'api_name', 'error_msg', 'retry_count']
};

// ===== 0. 시트 생성 =====
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  Logger.log('Sheets ready: ' + Object.keys(SHEETS).join(', '));
}

// ===== 공통: 재시도 포함 API 호출 =====
function fetchJson(apiName, url, params) {
  const key = PropertiesService.getScriptProperties().getProperty('SERVICE_KEY');
  if (!key) throw new Error('SERVICE_KEY가 스크립트 속성에 없습니다.');
  const query = Object.entries(Object.assign({ serviceKey: key }, params))
    .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const fullUrl = url + '?' + query;

  for (let attempt = 1; attempt <= CONFIG.MAX_RETRY; attempt++) {
    try {
      const res = UrlFetchApp.fetch(fullUrl, { muteHttpExceptions: true });
      const text = res.getContentText();
      // 공공데이터포털은 인증 오류 시 JSON 대신 XML을 돌려주는 경우가 많음
      if (res.getResponseCode() !== 200 || text.trim().startsWith('<')) {
        throw new Error('HTTP ' + res.getResponseCode() + ' / ' + text.slice(0, 200));
      }
      const json = JSON.parse(text);
      // HTTP 200이어도 결과코드가 00이 아니면 실패 (키 미등록, 파라미터 오류, NO_DATA 등)
      const header = json && json.response && json.response.header;
      if (header && header.resultCode && header.resultCode !== '00' && header.resultCode !== '0000') {
        throw new Error('resultCode ' + header.resultCode + ' / ' + header.resultMsg);
      }
      return json;
    } catch (e) {
      logError(apiName, e.message, attempt);
      if (attempt === CONFIG.MAX_RETRY) throw e;
      Utilities.sleep(1000 * attempt); // 1s, 2s 대기 후 재시도
    }
  }
}

function logError(apiName, msg, retry) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('error_log');
  if (sh) sh.appendRow([new Date(), apiName, msg, retry]);
  Logger.log('[' + apiName + '] retry ' + retry + ': ' + msg);
}

// 응답에서 item 배열을 안전하게 꺼내기 (1건이면 객체, 0건이면 빈 문자열로 오는 경우 처리)
function getItems(json) {
  const items = json && json.response && json.response.body && json.response.body.items;
  if (!items) return [];
  if (Array.isArray(items)) return items;            // 에어코리아: items가 바로 배열
  if (!items.item) return [];
  return Array.isArray(items.item) ? items.item : [items.item];  // TourAPI, 기상청
}

// ===== 1. 관광지 (TourAPI 영문) =====
function testTour() {
  const json = fetchJson('TourAPI', CONFIG.TOUR_URL, {
    numOfRows: 50, pageNo: 1, MobileOS: 'ETC', MobileApp: 'SeoulTripConcierge',
    _type: 'json', arrange: 'Q', areaCode: CONFIG.AREA_CODE
  });
  const items = getItems(json);
  const now = new Date();
  const rows = items
    .filter(it => it.mapx && it.mapy)                     // 좌표 없는 장소 제외
    .map(it => [
      it.contentid, it.title || '', 'Seoul', it.contenttypeid || '',
      it.addr1 || '',                                      // 키가 없으면 빈 값
      Number(it.mapy), Number(it.mapx),                    // mapy = 위도, mapx = 경도
      INDOOR_TYPES.includes(String(it.contenttypeid)),
      it.firstimage || '', now
    ]);
  writeRows('places', rows);
  Logger.log('TourAPI: ' + items.length + ' items, ' + rows.length + ' saved');
}

// ===== 2. 날씨 (기상청 단기예보) =====
function testWeather() {
  const { nx, ny } = latLngToGrid(CONFIG.CITY_LAT, CONFIG.CITY_LNG);
  const { baseDate, baseTime } = getLatestBaseTime();
  const json = fetchJson('KMA', CONFIG.WEATHER_URL, {
    numOfRows: 1000, pageNo: 1, dataType: 'JSON',
    base_date: baseDate, base_time: baseTime, nx: nx, ny: ny
  });
  const items = getItems(json);

  // category별 세로 데이터 -> 시간대별 가로 행으로 피벗
  const byTime = {};
  items.forEach(it => {
    const k = it.fcstDate + '_' + it.fcstTime;
    byTime[k] = byTime[k] || { date: it.fcstDate, time: it.fcstTime };
    byTime[k][it.category] = it.fcstValue;
  });
  const now = new Date();
  const rows = Object.values(byTime).map(t =>
    [t.date, t.time, nx, ny, t.TMP || '', t.POP || '', t.SKY || '', t.PTY || '', now]);
  writeRows('weather', rows);
  Logger.log('KMA: grid(' + nx + ',' + ny + ') base ' + baseDate + ' ' + baseTime + ', ' + rows.length + ' rows');
}

// 단기예보 발표시각: 02, 05, 08, 11, 14, 17, 20, 23시 (API 반영까지 약 10분 여유)
function getLatestBaseTime() {
  const now = new Date(Date.now() - 15 * 60 * 1000);
  const hours = [2, 5, 8, 11, 14, 17, 20, 23];
  const h = now.getHours();
  let base = hours.filter(x => x <= h).pop();
  if (base === undefined) {                       // 00~02시 -> 전날 23시
    now.setDate(now.getDate() - 1);
    base = 23;
  }
  return {
    baseDate: Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd'),
    baseTime: ('0' + base).slice(-2) + '00'
  };
}

// 위경도 -> 기상청 격자(nx, ny) 변환 (기상청 Lambert Conformal Conic 공식)
function latLngToGrid(lat, lng) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0;
  const OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const DEG = Math.PI / 180.0;
  const re = RE / GRID, slat1 = SLAT1 * DEG, slat2 = SLAT2 * DEG;
  const olon = OLON * DEG, olat = OLAT * DEG;
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = Math.pow(sf, sn) * Math.cos(slat1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = re * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * DEG * 0.5);
  ra = re * sf / Math.pow(ra, sn);
  let theta = lng * DEG - olon;
  if (theta > Math.PI) theta -= 2.0 * Math.PI;
  if (theta < -Math.PI) theta += 2.0 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5)
  };
}

// ===== 3. 대기질 (에어코리아) =====
function testAir() {
  if (CONFIG.AIR_URL.startsWith('PASTE')) throw new Error('CONFIG.AIR_URL에 요청주소를 넣어주세요.');
  const json = fetchJson('AirKorea', CONFIG.AIR_URL, {
    numOfRows: 100, pageNo: 1, returnType: 'json', sidoName: CONFIG.AIR_SIDO, ver: '1.0'
  });
  const items = getItems(json);
  Logger.log('AirKorea sample: ' + JSON.stringify(items[0]));  // 필드명 확인용
  const now = new Date();
  const rows = items.map(it => {
    const pm25 = toNum(it.pm25Value);
    return [it.stationName || it.msrstnNm || '', toNum(it.pm10Value), pm25,
            toNum(it.o3Value), pm25Grade(pm25), it.dataTime || '', now];
  });
  writeRows('air_quality', rows);
  Logger.log('AirKorea: ' + rows.length + ' rows');
}

// 측정 장비 점검 등으로 '-' 가 오는 값은 결측치(null)로 처리
function toNum(v) {
  const n = Number(v);
  return (v === '-' || v === '' || v == null || isNaN(n)) ? null : n;
}

// PM2.5 (㎍/㎥) 환경부 기준 4단계 등급화
function pm25Grade(v) {
  if (v === null) return 'Unknown';
  if (v <= 15) return 'Good';
  if (v <= 35) return 'Moderate';
  if (v <= 75) return 'Bad';
  return 'Very Bad';
}

// ===== 진단: 각 API의 원본 응답 앞부분을 로그로 확인 =====
// 실행 로그에 serviceKey는 찍히지 않음 (URL은 출력하지 않음)
function debugApis() {
  const key = PropertiesService.getScriptProperties().getProperty('SERVICE_KEY');
  Logger.log('SERVICE_KEY set: ' + (key ? 'YES (length ' + key.length + ')' : 'NO'));
  Logger.log('Active spreadsheet: ' + (SpreadsheetApp.getActiveSpreadsheet() ? 'OK' : 'NONE'));
  if (!key) return;

  const { nx, ny } = latLngToGrid(CONFIG.CITY_LAT, CONFIG.CITY_LNG);
  const { baseDate, baseTime } = getLatestBaseTime();
  const tests = [
    ['TourAPI', CONFIG.TOUR_URL, { numOfRows: 3, pageNo: 1, MobileOS: 'ETC', MobileApp: 'SeoulTripConcierge', _type: 'json', arrange: 'Q', areaCode: CONFIG.AREA_CODE }],
    ['KMA', CONFIG.WEATHER_URL, { numOfRows: 3, pageNo: 1, dataType: 'JSON', base_date: baseDate, base_time: baseTime, nx: nx, ny: ny }]
  ];
  if (!CONFIG.AIR_URL.startsWith('PASTE')) {
    tests.push(['AirKorea', CONFIG.AIR_URL, { numOfRows: 3, pageNo: 1, returnType: 'json', sidoName: CONFIG.AIR_SIDO, ver: '1.0' }]);
  }
  tests.forEach(([name, url, params]) => {
    const query = Object.entries(Object.assign({ serviceKey: key }, params))
      .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    try {
      const res = UrlFetchApp.fetch(url + '?' + query, { muteHttpExceptions: true });
      Logger.log('[' + name + '] HTTP ' + res.getResponseCode() + ' -> ' + res.getContentText().slice(0, 400));
    } catch (e) {
      Logger.log('[' + name + '] FETCH ERROR: ' + e.message);
    }
  });
}

// ===== 공통: 시트 덮어쓰기 (헤더 유지) =====
function writeRows(sheetName, rows) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}
