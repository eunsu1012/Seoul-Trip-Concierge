/**
 * Seoul Trip Concierge - Step 2: Gemini itinerary generation
 * ----------------------------------------------------------
 * Apps Script에서 [+] > 스크립트 > 파일 이름 "Gemini" 로 새 파일을 만들고 붙여넣기
 * 스크립트 속성 추가:
 *   GEMINI_API_KEY : Google AI Studio에서 발급한 키
 *   GEMINI_MODEL   : listGeminiModels() 로그에서 고른 모델 이름 (예: gemini-x.x-flash)
 * 실행 순서: listGeminiModels() -> testItinerary()
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_PLACES_IN_PROMPT = 60;   // 프롬프트 토큰 절약용 상한

function getProp(name) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  if (!v) throw new Error(name + '가 스크립트 속성에 없습니다.');
  return v;
}

// ===== 0. 내 키로 쓸 수 있는 모델 확인 =====
function listGeminiModels() {
  const res = UrlFetchApp.fetch(GEMINI_BASE + '/models?pageSize=100', {
    headers: { 'x-goog-api-key': getProp('GEMINI_API_KEY') },  // 키를 URL에 넣지 않음
    muteHttpExceptions: true
  });
  const json = JSON.parse(res.getContentText());
  if (!json.models) { Logger.log(res.getContentText()); return; }
  json.models
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .forEach(m => Logger.log(m.name.replace('models/', '') + '  |  ' + (m.displayName || '')));
}

// ===== 1. 시트 데이터 -> 프롬프트용 컨텍스트 =====
function readSheet(name) {
  const values = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name).getDataRange().getValues();
  const header = values.shift();
  return values.filter(r => r[0] !== '').map(r => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

// 기상청 PTY(강수형태) 0 = 없음, 그 외 = 비/눈
// 시간대(Morning/Afternoon/Evening)별로 최대 강수확률, 강수 여부, 평균 기온을 요약
function summarizeWeather() {
  const slots = { Morning: [9, 12], Afternoon: [12, 18], Evening: [18, 22] };
  const byDate = {};
  readSheet('weather').forEach(w => {
    const date = String(w.fcst_date);
    const hour = Number(String(w.fcst_time).padStart(4, '0').slice(0, 2));
    Object.entries(slots).forEach(([slot, [from, to]]) => {
      if (hour < from || hour >= to) return;
      byDate[date] = byDate[date] || {};
      const s = byDate[date][slot] = byDate[date][slot] || { pops: [], temps: [], rain: false };
      if (w.pop !== '') s.pops.push(Number(w.pop));
      if (w.temp !== '') s.temps.push(Number(w.temp));
      if (w.pty !== '' && Number(w.pty) > 0) s.rain = true;
    });
  });
  // 정리: date -> slot -> { pop, temp, rain }
  const out = {};
  Object.keys(byDate).sort().forEach(date => {
    out[date] = {};
    Object.entries(byDate[date]).forEach(([slot, s]) => {
      out[date][slot] = {
        max_rain_prob: s.pops.length ? Math.max(...s.pops) : null,
        avg_temp_c: s.temps.length ? Math.round(s.temps.reduce((a, b) => a + b, 0) / s.temps.length) : null,
        rain_or_snow: s.rain
      };
    });
  });
  return out;
}

// 서울 측정소 평균 PM2.5와 등급 (결측치 제외)
function summarizeAir() {
  const vals = readSheet('air_quality').map(a => a.pm25).filter(v => v !== '' && v !== null).map(Number);
  if (!vals.length) return { avg_pm25: null, grade: 'Unknown' };
  const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  return { avg_pm25: avg, grade: pm25Grade(avg) };   // pm25Grade는 Code.gs에 있음
}

const TYPE_LABEL = { '75': 'Leisure', '76': 'Attraction', '78': 'Culture', '79': 'Shopping', '80': 'Stay', '82': 'Restaurant', '85': 'Festival' };

function getPlaces() {
  return readSheet('places')
    .filter(p => String(p.contenttypeid) !== '80')          // 숙소는 일정 장소에서 제외
    .slice(0, MAX_PLACES_IN_PROMPT)
    .map(p => ({
      id: String(p.contentid),
      name: p.title,
      type: TYPE_LABEL[String(p.contenttypeid)] || 'Other',
      indoor: p.is_indoor === true || p.is_indoor === 'TRUE',
      district: (String(p.addr).match(/([A-Za-z-]+-gu)/) || [, ''])[1]   // 주소에서 구 이름 추출
    }));
}

// 규칙 기반 판단: 비/눈 또는 강수확률 60% 이상 또는 대기질 Bad 이상이면 실내만
function buildSlotRules(weather, air) {
  const badAir = ['Bad', 'Very Bad'].includes(air.grade);
  const rules = {};
  Object.entries(weather).forEach(([date, slots]) => {
    rules[date] = {};
    Object.entries(slots).forEach(([slot, w]) => {
      const wet = w.rain_or_snow || (w.max_rain_prob !== null && w.max_rain_prob >= 60);
      rules[date][slot] = Object.assign({}, w, { indoor_only: wet || badAir });
    });
  });
  return rules;
}

// ===== 2. 프롬프트 =====
const SYSTEM_PROMPT = [
  'You are "Seoul Trip Concierge", a friendly local travel planner for foreign visitors in Seoul.',
  'Rules:',
  '1. Use ONLY places from the provided PLACES list. Refer to them by their "id". Never invent places.',
  '2. If a time slot has "indoor_only": true, choose only places with "indoor": true for that slot.',
  '3. Plan 3 slots per day (Morning, Afternoon, Evening). Include at least one Restaurant per day if available.',
  '4. Group places in the same district on the same day to reduce travel.',
  '5. Write in clear, simple English. Keep each reason under 25 words.',
  '6. Write "weather_note" ONLY from the given WEATHER data (temperature in Celsius, rain probability, air quality). Do not guess the season.',
  '7. Respond with JSON only, matching the given schema.'
].join('\n');

// Gemini 구조화 출력 스키마 (JSON 형식 강제)
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    days: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          date: { type: 'STRING' },
          weather_note: { type: 'STRING' },
          slots: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                time: { type: 'STRING', enum: ['Morning', 'Afternoon', 'Evening'] },
                place_id: { type: 'STRING' },
                reason: { type: 'STRING' }
              },
              required: ['time', 'place_id', 'reason']
            }
          }
        },
        required: ['date', 'weather_note', 'slots']
      }
    },
    tips: { type: 'ARRAY', items: { type: 'STRING' } }
  },
  required: ['summary', 'days', 'tips']
};

// ===== 3. 메인: 일정 생성 =====
function generateItinerary(userQuery, days) {
  const started = Date.now();
  days = Math.min(Math.max(Number(days) || 1, 1), 3);   // 단기예보는 약 3일치라 최대 3일
  try {
    const air = summarizeAir();
    const rules = buildSlotRules(summarizeWeather(), air);
    const dates = Object.keys(rules).slice(0, days);
    const places = getPlaces();
    if (!places.length) throw new Error('places 시트가 비어 있습니다.');

    const userPrompt = [
      'USER REQUEST: ' + userQuery,
      'TRIP DATES (use these, in order, format yyyyMMdd): ' + JSON.stringify(dates),
      'CURRENT MONTH: ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'MMMM'),
      'AIR QUALITY (Seoul average): ' + JSON.stringify(air),
      'WEATHER & SLOT RULES: ' + JSON.stringify(dates.reduce((o, d) => (o[d] = rules[d], o), {})),
      'PLACES: ' + JSON.stringify(places)
    ].join('\n\n');

    const raw = callGemini(userPrompt);
    const model = raw._model;
    delete raw._model;
    const result = validateItinerary(raw, places, rules);
    result.quality.model = model;
    logRequest(userQuery, days, Date.now() - started, 'OK (' + model + ')');
    return result;
  } catch (e) {
    logRequest(userQuery, days, Date.now() - started, 'ERROR: ' + e.message);
    throw e;
  }
}

// 사용할 모델 순서: GEMINI_MODEL -> GEMINI_FALLBACK_MODELS(쉼표 구분, 없으면 기본값)
function getModelChain() {
  const fallback = PropertiesService.getScriptProperties().getProperty('GEMINI_FALLBACK_MODELS')
    || 'gemini-3.5-flash,gemini-3.5-flash-lite';
  const chain = [getProp('GEMINI_MODEL')].concat(fallback.split(',').map(s => s.trim()).filter(Boolean));
  return chain.filter((m, i) => chain.indexOf(m) === i);   // 중복 제거
}

// 모델 체인 순서대로 시도: 과부하(503)·사용량 초과(429)면 다음 모델로 전환
function callGemini(userPrompt) {
  const chain = getModelChain();
  let lastError;
  for (const model of chain) {
    try {
      const result = callGeminiModel(model, userPrompt);
      result._model = model;                    // 실제 응답한 모델 기록
      return result;
    } catch (e) {
      lastError = e;
      // 과부하(503/500), 사용량 초과(429), 모델 없음(404)이면 다음 모델로 전환
      const switchable = /HTTP (503|500|429|404)/.test(e.message);
      if (!switchable) throw e;                 // 키 오류(401/403) 등은 다른 모델로 바꿔도 소용없음
      Logger.log('Switching model: ' + model + ' unavailable');
    }
  }
  throw lastError;
}

// 단일 모델 호출 (재시도 + 형식 오류 시 재요청)
function callGeminiModel(model, userPrompt) {
  const url = GEMINI_BASE + '/models/' + model + ':generateContent';
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.4,                       // 규칙 준수를 위해 낮게
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA
    }
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json',
        headers: { 'x-goog-api-key': getProp('GEMINI_API_KEY') },
        payload: JSON.stringify(body), muteHttpExceptions: true
      });
      const code = res.getResponseCode();
      if (code !== 200) throw new Error('HTTP ' + code + ' / ' + res.getContentText().slice(0, 300));
      const text = JSON.parse(res.getContentText()).candidates[0].content.parts[0].text;
      return JSON.parse(text);                // JSON이 깨지면 여기서 예외 -> 재시도
    } catch (e) {
      logError('Gemini:' + model, e.message, attempt);   // logError는 Code.gs에 있음
      // 429를 제외한 4xx(잘못된 요청, 인증, 모델 없음)는 재시도해도 같으므로 바로 종료
      const noRetry = /HTTP 4\d\d/.test(e.message) && !/HTTP 429/.test(e.message);
      if (noRetry || attempt === 3) throw e;
      Utilities.sleep(1500 * attempt);
    }
  }
}

// 사후 검증: 목록에 없는 장소 제거(환각 방지), 실내 규칙 위반 표시, 장소 정보 붙이기
function validateItinerary(itin, places, rules) {
  const byId = Object.fromEntries(places.map(p => [p.id, p]));
  let removed = 0, violations = 0;
  itin.days.forEach(day => {
    day.slots = day.slots.filter(s => {
      if (!byId[s.place_id]) { removed++; return false; }
      return true;
    }).map(s => {
      const p = byId[s.place_id];
      const rule = rules[day.date] && rules[day.date][s.time];
      const violated = !!(rule && rule.indoor_only && !p.indoor);
      if (violated) violations++;
      return Object.assign({}, s, { name: p.name, type: p.type, indoor: p.indoor, district: p.district, rule_violation: violated });
    });
  });
  itin.quality = { removed_unknown_places: removed, indoor_rule_violations: violations };
  return itin;
}

function logRequest(query, days, ms, status) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('requests_log');
  if (sh) sh.appendRow([new Date(), query, 'Seoul', days, ms, status]);
}

// ===== 4. 테스트 =====
function testItinerary() {
  const result = generateItinerary('2 days in Seoul. I love history and street food. Rainy-day friendly please.', 2);
  Logger.log(JSON.stringify(result, null, 2));
}

// 시연용: 비 오는 상황을 강제로 만들어 실내 전환이 되는지 확인
function testRainyScenario() {
  const original = buildSlotRules;
  buildSlotRules = function (weather, air) {          // 모든 시간대를 비로 가정
    const r = original(weather, air);
    Object.values(r).forEach(slots => Object.values(slots).forEach(s => { s.rain_or_snow = true; s.indoor_only = true; }));
    return r;
  };
  const result = generateItinerary('1 day in Seoul, anything fun.', 1);
  Logger.log(JSON.stringify(result, null, 2));
}
