/**
 * Seoul Trip Concierge - Step 3: Web App + automation triggers
 * ------------------------------------------------------------
 * Apps Script에 새 스크립트 파일 "WebApp", 새 HTML 파일 "Index"를 만들고 붙여넣기
 * 1) setupTriggers() 한 번 실행 -> 데이터 자동 갱신 시작
 * 2) [배포] > [새 배포] > 유형: 웹 앱 / 실행: 나 / 액세스: 모든 사용자
 */

const MAX_QUERY_LENGTH = 300;      // 입력 길이 제한 (프롬프트 남용 방지)
const MAX_REQUESTS_PER_HOUR = 30;  // 공개 URL에서 Gemini 사용량 보호

// ===== 웹앱 진입점 =====
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Seoul Trip Concierge')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ===== 화면 상단 "Live data" 패널 =====
function getDashboard() {
  const air = summarizeAir();
  const weather = summarizeWeather();
  const today = Object.keys(weather)[0];
  const places = readSheet('places');
  const updated = readSheet('weather').map(w => w.updated_at).filter(Boolean)[0];
  return {
    air: air,
    today: today,
    todayWeather: today ? weather[today] : {},
    placeCount: places.length,
    indoorCount: places.filter(p => p.is_indoor === true || p.is_indoor === 'TRUE').length,
    updatedAt: updated ? Utilities.formatDate(new Date(updated), 'Asia/Seoul', 'MMM d, HH:mm') + ' KST' : 'N/A'
  };
}

// ===== 일정 생성 (화면에서 google.script.run 으로 호출) =====
function planTrip(query, days) {
  query = String(query || '').trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) throw new Error('Please tell us what kind of trip you want.');
  checkRateLimit();

  const started = Date.now();
  const result = generateItinerary(query, days);

  // 장소 사진 붙이기 (places 시트의 image_url)
  const images = Object.fromEntries(readSheet('places').map(p => [String(p.contentid), p.image_url]));
  result.days.forEach(d => d.slots.forEach(s => { s.image = images[s.place_id] || ''; }));
  result.quality.response_ms = Date.now() - started;
  return result;
}

// 시간당 요청 수 제한 (CacheService: 1시간 단위 카운터)
function checkRateLimit() {
  const cache = CacheService.getScriptCache();
  const key = 'req_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMddHH');
  const count = Number(cache.get(key) || 0);
  if (count >= MAX_REQUESTS_PER_HOUR) throw new Error('Too many requests right now. Please try again later.');
  cache.put(key, String(count + 1), 3600);
}

// ===== 자동화: 시간 기반 트리거 =====
function setupTriggers() {
  // 중복 방지: 기존 트리거 삭제 후 재생성
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('testTour').timeBased().everyDays(1).atHour(4).create();   // 관광지: 매일 04시
  ScriptApp.newTrigger('testWeather').timeBased().everyHours(3).create();          // 날씨: 3시간마다
  ScriptApp.newTrigger('testAir').timeBased().everyHours(1).create();              // 대기질: 1시간마다
  Logger.log('Triggers: ' + ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()).join(', '));
}
