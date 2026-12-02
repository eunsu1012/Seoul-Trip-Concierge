# ✈️ Seoul Trip Concierge - Weather-Aware AI Travel Planner

An AI travel concierge that builds weather-aware Seoul itineraries for foreign visitors.
Built on Google Apps Script, Google Sheets, and Gemini, using live data from Korea's public APIs.

🔗 **Live Demo:** [Web App]([https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec](https://script.google.com/macros/s/AKfycbwcBEZABN3A8oym-MOgo4L9ErU9SLRyiLhvk2fhPX2L3AAZDTt27TzFlZDrcdFHJPNARw/exec))

---

## 📌 Overview

This project is an **end-to-end AI service** that collects tourism, weather, and air quality data
from Korea's public data portal (공공데이터포털) on a schedule and stores it in Google Sheets.
Gemini then turns that data into a day-by-day itinerary that fits the day's conditions.

When it rains or the air quality is bad, the service plans indoor places only.
The AI can only recommend places that exist in the database.

---

## 🎯 Objectives

- Combine three separate public datasets (tourism, weather, air quality) into one automated pipeline
- Keep fixed decisions in code rules and leave flexible choices to the AI
- Prevent AI hallucination by restricting and validating recommended places
- Ship a working English web app that foreign travelers can use right away

---

## 🏗️ Architecture
```
Apps Script Triggers (hourly / 3-hourly / daily)
      ↓
Apps Script : collector ─ API keys from Script Properties
      ├── KTO TourAPI (English)       → places
      ├── KMA Short-term Forecast     → weather
      └── AirKorea Air Pollution      → air_quality
      ↓
Google Sheets (database)
      ↓
Apps Script : rule engine ─ marks indoor-only time slots
      ↓
Gemini API (gemini-3.8-flash → fallback models)
      ↓
Apps Script : validator ─ drops unknown places, flags rule violations
      ↓
Web App (English UI)
```

---

## 🧠 Key Features

- Natural-language trip requests in English (1–3 days)
- Live data panel showing Seoul air quality, today's weather, and database size
- Indoor-only planning for time slots with rain, a rain chance of 60% or more, or bad air
- Hallucination guard: Gemini picks places by ID only, and every response is validated
- Automatic model fallback when the primary Gemini model is overloaded
- Fully automated data refresh with zero manual intervention
- API keys kept in Script Properties and never committed to the repository

---

## 🔌 Data Sources & Services Used

| Source / Service | Purpose |
|---|---|
| KTO TourAPI (English) | Seoul attractions, culture, shopping, and restaurant data |
| KMA Short-term Forecast | Hourly temperature, rain probability, and precipitation |
| AirKorea Air Pollution API | Real-time PM2.5 / PM10 by monitoring station |
| Google Apps Script | Data collection, preprocessing, triggers, and web server |
| Google Sheets | Database (5 sheets: places, weather, air_quality, logs) |
| Gemini API | Itinerary generation with structured JSON output |

---

## 🧹 Data Processing

- Converted latitude/longitude to the KMA 5km forecast grid (Lambert Conformal Conic)
- Calculated the latest forecast release time (8 releases per day)
- Pivoted KMA's category-per-row format into one row per time slot
- Handled missing values (`-` readings → null, missing keys → defaults)
- Graded PM2.5 into Good / Moderate / Bad / Very Bad and tagged places as indoor or outdoor
- Unified the different JSON response structures with a single parser

---

## 🔄 Pipeline Flow

1. Time-driven triggers run the collectors automatically (air hourly, weather every 3 hours, places daily)
2. Apps Script calls the three public APIs, with retries and error logging
3. Cleaned data is saved to Google Sheets
4. A user submits a trip request through the web app
5. The rule engine marks which time slots must be indoor-only
6. Gemini builds the itinerary as structured JSON
7. The validator checks every place and returns the result to the UI

---

## 📊 Key Results

- Integrated 3 public APIs into a 50-place Seoul database (34 indoor)
- **0 hallucinated places** and **0 indoor-rule violations** in itinerary tests
- Rainy-day scenario: every time slot correctly switched to indoor places
- Automatic fallback: `gemini-3.8-flash` returned 503 and `gemini-3.5-flash` answered instead
- Built-in protection: 30 requests per hour and a 300-character input limit

---

## 📈 Screenshots

| Main | Itinerary | Rainy-day Mode |
|---|---|---|
| ![main](docs/main.png) | ![result](docs/result.png) | ![rainy](docs/rainy.png) |

---

## 🛠️ Tech Stack

- Google Apps Script (JavaScript)
- Google Sheets
- Gemini API
- HTML / CSS / JavaScript
- Korea Public Data Portal Open APIs

---

## 📁 Project Structure

```
seoul-trip-concierge/
│
├── Code.gs        # Sheet setup, public API collectors, preprocessing
├── Gemini.gs      # Rule engine, prompt, Gemini call, fallback, validation
├── WebApp.gs      # Web server, rate limit, automation triggers
├── Index.html     # English user interface
├── docs/          # Screenshots
└── README.md
```

---

## ⚙️ Setup

1. Apply for the 3 APIs on [data.go.kr](https://www.data.go.kr) and create a Gemini API key in Google AI Studio
2. In Apps Script, go to **Project Settings → Script Properties** and add:
   `SERVICE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`
3. Run `setupSheets()` → `testTour()` → `testWeather()` → `testAir()` → `setupTriggers()`
4. Deploy as a **Web app** (Execute as: Me / Access: Anyone)

---

## 🚀 Results

- Fully automated service running 24/7 on Google's free infrastructure
- Weather-aware English itineraries generated in real time from live public data
- Stable under model outages thanks to retries and automatic model fallback
- Every result shows the model used, response time, and validation metrics

---

## 👤 Developer

Park, Eunsoo

---

## ✔️ Summary

> A weather-aware AI travel planner that combines Korean public tourism, weather,
> and air quality data with Gemini to build safe, real-place-only Seoul itineraries
> for foreign visitors.
