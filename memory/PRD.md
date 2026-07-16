# KiraeKa — Product Requirements Document (implementation snapshot)

**App:** KiraeKa — rent + electricity tracker for small independent landlords (1–20 tenants) and their tenants.
**Stack (this build):** Expo (React Native) + FastAPI + MongoDB. (Original spec was Flutter + Firebase — adapted to Emergent platform.)

## Goal
Give a small landlord (Owner) and their tenant (Tenant) a single, shared, timestamped source of truth for rent + electricity dues, with UPI deep-link payment (Path A) as the only in-app payment option. Razorpay was explicitly removed per user request.

## Users & Auth
- **Owner** — creates tenant slots, bills, electricity readings; confirms tenant-reported payments.
- **Tenant** — auto-linked by phone number when they log in; sees pending dues; pays via UPI; marks as paid.
- **Auth:** Phone + 6-digit OTP. Currently DEV-MODE (OTP returned in API response + logged; universal shortcut `123456`). Swap to Twilio/MSG91/Firebase in one endpoint later.

## Core flows implemented
1. Google sign-in → role picker (owner/tenant).
2. Owner: dashboard with total outstanding + tenant list + FAB "Add tenant".
3. Owner: add / view / delete tenant (name, email, room, monthly rent, ₹/unit).
4. Owner: create rent bill (period, amount, late fee, grace).
5. Owner: log electricity reading (auto-computes units, bill, outstanding running balance).
6. Owner: confirm tenant's manually-reported payment.
7. Owner: send WhatsApp reminder deep link on overdue bills.
8. Tenant: dashboard hero card with total due (rent + electricity breakdown) + bill list.
9. Tenant: bill detail with Pay via UPI (opens `upi://pay` deep link with owner's VPA), Pay in-app (STUB), and "I've paid" (marks awaiting-confirmation).
10. Notifications: in-app polled list, marked read on view.
11. Profile: edit name + UPI VPA (owner); sign out.
12. Demo seeding on first Owner role selection.

## What's stubbed / deferred
- **Razorpay Path B** is a fake-success server endpoint (`/api/bills/{id}/pay-online-stub`) marked with `stub: true` in the response. Real keys will replace it.
- **Push notifications** — deferred (polling is sufficient at this scale).
- **Live payments / KYC / settlement** — deferred.
- **Multi-property per owner, partial payments, refunds, PDF receipts, dark mode, multi-language** — deferred per PRD non-goals.

## Backend endpoints
- `POST /api/auth/session`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/set-role`, `PATCH /api/auth/profile`
- `GET/POST /api/tenants`, `GET/PATCH/DELETE /api/tenants/{id}`
- `GET/POST /api/tenants/{id}/bills`, `GET/DELETE /api/bills/{id}`
- `POST /api/bills/{id}/mark-paid`, `POST /api/bills/{id}/confirm`, `POST /api/bills/{id}/pay-online-stub`
- `GET/POST /api/tenants/{id}/electricity`
- `GET /api/notifications`, `POST /api/notifications/read-all`
- `POST /api/seed/demo`

## Data model (MongoDB collections)
`users`, `user_sessions`, `tenants`, `bills`, `electricity`, `notifications` — all keyed by string UUIDs; `_id` is never returned.

## Success metrics (from PRD)
Migration success, payment path adoption (A vs B), confirmation latency, dispute rate, owner manual-confirmation load — measurable via existing timestamps on each bill.
