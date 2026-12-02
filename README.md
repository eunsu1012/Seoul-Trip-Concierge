# Seoul Trip Concierge

**Weather-aware Seoul itineraries for foreign travelers, built from live Korean public data and Gemini.**

Tell it what kind of trip you want in plain English. It combines live tourism, weather and air-quality data, decides which time slots need indoor plans, and asks Gemini to build a day-by-day itinerary using only real places from the database.

🔗 **Live demo:** [Web App URL](https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec)
🎬 **Demo video:** [link](#)
📊 **Data sheet (view only):** [link](#)

<!-- Replace with your screenshots -->
| Main screen | Itinerary | Rainy-day mode |
|---|---|---|
| ![main](docs/main.png) | ![result](docs/result.png) | ![rainy](docs/rainy.png) |

---

## Why

Travelers in Seoul have to check tourism sites, weather forecasts and fine-dust levels separately, then piece a plan together by hand. When it rains or the air turns bad, the plan falls apart and there is no quick alternative.

Korea's public data portal already publishes all three datasets in real time. Seoul Trip Concierge connects them and turns them into a plan that respects the conditions of the day.

## Features

- **Natural-language requests** in English, for trips of 1 to 3 days
- **Live data panel** showing current Seoul air quality, today's temperature range and rain chance, and the size of the place database
- **Weather-aware planning:** time slots with rain, a rain chance of 60% or more, or bad air quality get indoor places only
- **Hallucination guard:** Gemini can only pick places by ID from the database, and every response is checked against it
- **District grouping:** places in the same district are grouped on the same day to cut travel time
- **Automatic data refresh** with time-driven triggers
- **Model fallback:** if the primary Gemini model is overloaded, the app switches to a backup model automatically
- **Quality metrics** on every result: model used, response time, places removed, rule violations

## Architecture

```
[Public Open APIs]
  KTO TourAPI (English) · KMA Short-term Forecast · AirKorea
        │  time-driven triggers (1h / 3h / 1d)
        ▼
[Apps Script: collect & preprocess]
  grid conversion · pivot · missing values · grading · indoor tagging
        ▼
[Google Sheets as DB]
  places · weather · air_quality · requests_log · error_log
        ▼
[Apps Script server]
  rule engine (indoor_only) → prompt builder
        ▼
[Gemini API]  primary model → fallback models
        ▼
[Validator]  drop unknown places · flag rule violations
        ▼
[Web App UI (English)]
```

### Design principle: rules decide, AI composes

Weather decisions are **not** left to the model.

1. **Code (rules):** summarizes each time slot (Morning 09–12, Afternoon 12–18, Evening 18–22) and marks it `indoor_only` when there is rain or snow, a rain chance of 60% or more, or PM2.5 at "Bad" or worse.
2. **Gemini (generation):** picks places within those constraints, builds the schedule and writes a short reason for each stop.
3. **Code (validation):** removes any place ID not in the database and flags any outdoor place in an `indoor_only` slot.

## Data Sources

All data comes from [data.go.kr](https://www.data.go.kr) (Korea Public Data Portal).

| API | Provider | Used for |
|---|---|---|
| English Tourism Information Service (`EngService2/areaBasedList2`) | Korea Tourism Organization | Seoul attractions, culture, shopping, restaurants (English) |
| Short-term Forecast Service (`VilageFcstInfoService_2.0/getVilageFcst`) | Korea Meteorological Administration | Hourly temperature, rain probability, sky, precipitation type |
| Air Pollution Information (`ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty`) | Korea Environment Corporation (AirKorea) | Real-time PM10, PM2.5, O₃ by station |

### Sheet schema

| Sheet | Columns |
|---|---|
| `places` | contentid, title, area, contenttypeid, addr, lat, lng, is_indoor, image_url, updated_at |
| `weather` | fcst_date, fcst_time, nx, ny, temp, pop, sky, pty, updated_at |
| `air_quality` | station, pm10, pm25, o3, pm25_grade, data_time, updated_at |
| `requests_log` | timestamp, user_query, area, days, response_time_ms, status |
| `error_log` | timestamp, api_name, error_msg, retry_count |

### Preprocessing

- **Lat/lng → KMA grid:** the forecast API uses a 5 km grid (`nx`, `ny`), so coordinates are converted with KMA's Lambert Conformal Conic formula. Seoul City Hall maps to (60, 127).
- **Latest forecast time:** forecasts are issued 8 times a day (02, 05, …, 23h). The script picks the most recent one, with a 15-minute buffer.
- **Pivot:** KMA returns one row per category. Rows are reshaped into one row per time slot.
- **Missing values:** `-` readings from AirKorea become `null` and are left out of averages. Missing keys in TourAPI responses get defaults, and places without coordinates are dropped.
- **Derived fields:** PM2.5 is graded as Good ≤15 / Moderate ≤35 / Bad ≤75 / Very Bad. Content types 78 (culture), 79 (shopping) and 82 (restaurant) are tagged as indoor. The district name is extracted from the address.
- **Unified parsing:** TourAPI and KMA return `items.item`, while AirKorea returns `items` as an array. One helper handles both.

## Gemini Integration

| Setting | Value |
|---|---|
| Endpoint | `generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` |
| Primary model | `gemini-3.8-flash` (pinned version for reproducible results) |
| Fallback chain | `gemini-3.5-flash` → `gemini-3.5-flash-lite` |
| Temperature | 0.4 |
| Output | `responseMimeType: application/json` + `responseSchema` |
| Auth | API key sent in the `x-goog-api-key` header, never in the URL |

**System prompt (summary)**
- Role: a friendly local travel planner for foreign visitors in Seoul
- Use only places from the provided list, referenced by ID
- Respect `indoor_only` slots
- Plan 3 slots per day and include a restaurant when possible
- Group places by district
- Write the weather note only from the given data, without guessing the season
- Return JSON that matches the schema

## Project Structure

```
.
├── Code.gs        # Sheet setup, public API calls, preprocessing, retry & error logging
├── Gemini.gs      # Context building, rule engine, prompt, Gemini call, model fallback, validation
├── WebApp.gs      # doGet, dashboard data, planTrip endpoint, rate limit, triggers
├── Index.html     # English UI (live data panel, request form, itinerary cards)
└── README.md
```

## Setup

### 1. Get API keys
- **data.go.kr:** apply for the three APIs listed above. They are usually approved automatically, and one service key works for all of them.
- **Google AI Studio:** create a Gemini API key. New keys may start with `AQ.`. That is the new key format and works with this project.

### 2. Create the Apps Script project
1. Create a new Google Sheet.
2. Open **Extensions → Apps Script**.
3. Add the files `Code.gs`, `Gemini.gs`, `WebApp.gs` and the HTML file `Index` (named exactly `Index`).

### 3. Add Script Properties
**Project Settings → Script Properties**

| Property | Value |
|---|---|
| `SERVICE_KEY` | data.go.kr **decoding** key |
| `GEMINI_API_KEY` | Gemini API key |
| `GEMINI_MODEL` | e.g. `gemini-3.8-flash` (run `listGeminiModels()` to see what your key supports) |
| `GEMINI_FALLBACK_MODELS` | *(optional)* comma-separated backup models |

> 🔒 API keys are stored in Script Properties and are **never committed to this repository.**

### 4. Run once
```
setupSheets()       // create the 5 sheets
debugApis()         // check the key and raw API responses
testTour()          // fill places
testWeather()       // fill weather
testAir()           // fill air_quality
testItinerary()     // generate a sample itinerary
testRainyScenario() // force rain in every slot and check indoor-only planning
setupTriggers()     // start automatic refresh
```

### 5. Deploy
**Deploy → New deployment → Web app**
- Execute as: **Me**
- Who has access: **Anyone**

To ship code changes later, use **Manage deployments → Edit → New version** so the URL stays the same.

## Reliability & Security

| Case | Handling |
|---|---|
| Public API failure | Up to 3 retries with backoff, logged to `error_log` |
| HTTP 200 with an error result code | The `resultCode` header is checked (`00` / `0000` = OK) |
| XML error response from data.go.kr | Treated as a failure |
| Gemini 503 / 429 / 500 | Retry, then switch to the next model in the chain |
| Gemini 404 / 401 | No retry, since it would fail the same way. Move on right away. |
| Broken JSON from the model | Re-request |
| Unknown place IDs | Removed in validation |
| Public URL abuse | 30 requests per hour (CacheService) and a 300-character input limit |
| XSS | All model output is HTML-escaped before rendering |
| Key exposure | Keys live only in Script Properties. All external calls run server-side. |

## Test Results

| Test | Result |
|---|---|
| Public API integration (3 APIs) | ✅ All responding, data saved to Sheets |
| Grid conversion | ✅ Seoul City Hall → (60, 127), matches the API response |
| 2-day itinerary | ✅ 0 unknown places, 0 rule violations, grouped by district |
| Rainy-day scenario | ✅ All slots indoor, 0 rule violations |
| Model fallback | ✅ `gemini-3.8-flash` returned 503 → answered by `gemini-3.5-flash` |
| Average response time | _fill in from `requests_log`_ |

## Lessons Learned

- **Decide what the AI should and shouldn't do.** Fixed rules such as weather thresholds belong in code. Flexible work such as choosing places and writing explanations fits the model.
- **Always validate model output.** The first test run turned up both a data-labeling bug (restaurants tagged as outdoor) and a reasoning error (the model called December "autumn"). Each one needed a different kind of fix.
- **External dependencies change.** An undocumented API endpoint, a retired model and a new key format all came up during development. Keeping model names and URLs in config, and planning fallback paths, made each one quick to fix.

## Roadmap

- [ ] Multilingual UI (TourAPI also serves Japanese, Chinese and other languages)
- [ ] Map view and travel-time-aware routing
- [ ] More cities (Busan, Jeju) and district-level air quality
- [ ] User feedback loop to improve ranking
- [ ] Move to Cloud Run with monitoring if traffic grows

## Tech Stack

Google Apps Script · Google Sheets · Gemini API · HTML/CSS/JavaScript · data.go.kr Open APIs

## Acknowledgments

Data provided by the Korea Tourism Organization, the Korea Meteorological Administration and the Korea Environment Corporation (AirKorea) through [data.go.kr](https://www.data.go.kr). Place images are from the KTO TourAPI.

Built as the final project for *Practical Prototyping with Google AI* (KDC).
