# NIFTY Journal

Personal journal and coach for intraday NIFTY options, built from `PRD_NIFTY_trading_journal.md`.
It sizes every trade before entry, blocks trades that break the rules, logs trades in a few taps,
prices each leak in rupees, and tracks the 4-stage journey (Diagnose → Fix leaks → Prove edge → Scale).

## Run

Everything runs on your Mac: the app, the sign-in, and the database (a SQLite file in `data/`).

```bash
npm install
npm start        # build the app and run it with the server: http://localhost:5200
npm run dev      # while changing code: app on :5199, server on :5200
npm test         # formula and sync tests
```

**On your phone:** keep the Mac on the same Wi-Fi, run `npm start`, and open the address the server prints
(`http://<your-mac-ip>:5200`). Use "Add to Home Screen" to install it. If the Mac is off, the phone keeps
working from its own copy and syncs when the Mac is back.

## Segments

F&O and Equity are separate journals in one account, switched at the top of each screen. Each has its own
capital, risk rules, strategies, trades, stats and 4-stage journey. Equity trades are intraday (MIS charges),
swing or delivery (CNC charges); shorts are intraday only. P&L is counted on the day a trade closes.

## Market tab

End-of-day data from the daily reports NSE publishes for download on archives.nseindia.com: index and sector
closes, option open interest by strike (PCR, max pain, call and put walls), and participant-wise open interest
(FII, retail, Pro, DII). The Mac fetches each file once with a plain request and keeps it in `data/market/`.
Reports appear after market hours, so this is the latest close, not live data.

The server asks NSE for the day's reports at most twice a day: on weekdays at 8 pm IST, and at 9 pm
only if they weren't all in at 8. The checks are recorded in `data/market/checks.json` before they run,
so restarting the server can't repeat one. Opening the Market tab never asks NSE for today's reports;
it shows the Mac's saved copy. At startup the server fills in past days it's missing (each file once).

## Hosting on Vercel

The same code runs on Vercel: `api/index.mjs` serves the API, the database is Turso (set
`TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`; without them it uses `data/journal.db`), and Vercel Schedules
call `api/market-check.mjs` at 8 pm and 9 pm IST on weekdays. Set `ALLOWED_PHONES` to your number so
nobody else can create an account on the public URL.

## Sign-in and data

- Sign in with your mobile number and a 4–6 digit PIN. Five wrong PINs lock sign-in for 5 minutes.
- Forgot the PIN: `npm run reset-pin -- 9876543210 1234` (your number, then the new PIN).
- The database is `data/journal.db`. Copy that file to back everything up. Settings → Export backup also works.
- Each trade is its own row, so phone and laptop can edit different trades at once. When the same trade is
  edited on two devices, the last save wins.
- Signing out clears that device's copy; the data stays on the Mac.

## Where things live

| PRD | Code |
|---|---|
| 6A/6B settings and limits | `src/lib/types.ts`, `src/lib/charges.ts` |
| F1 sizer | `src/lib/sizer.ts`, `src/ui/Sizer.tsx` |
| F2 log, edit/delete with audit | `src/lib/trade.ts`, `src/ui/TradeSheet.tsx` |
| F3 breakers, F11 streak | `src/lib/breakers.ts` |
| F4 dashboard, 6C, F5, F9 | `src/lib/stats.ts`, `src/ui/Dashboard.tsx` |
| F10 mistake cost | `src/lib/leaks.ts` |
| 4-stage journey, focus coach | `src/lib/journey.ts`, `src/lib/focus.ts`, `src/ui/Journey.tsx` |
| Onboarding plan | `src/lib/plan.ts`, `src/ui/Onboarding.tsx` |
| Server, database, sign-in | `server/index.mjs`, `server/db.mjs` |
| Sync | `src/lib/sync-core.ts` (merge rules), `src/lib/sync.ts` |
| Equity sizer and charges | `src/lib/equitySizer.ts`, `src/lib/charges.ts`, `src/ui/EquitySizer.tsx` |
| Market data | `server/market.mjs`, `src/ui/Market.tsx` |
| F7 review, F8 CSV, F12 tax | `src/ui/Today.tsx`, `src/lib/export.ts`, `src/ui/Journal.tsx` |
