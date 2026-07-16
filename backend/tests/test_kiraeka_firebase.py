"""KiraeKa backend tests (Firebase auth path).

Firebase phone auth cannot be automated end-to-end without a Firebase test
number in the console, so we bypass the /api/auth/firebase endpoint for the
authenticated-flow tests by seeding users + user_sessions rows directly
into MongoDB. The Firebase endpoint itself is still tested with malformed
tokens to prove the JWKS-verification path is wired and returns 401.
"""
import os
import uuid
import pytest
import requests
from datetime import datetime, timezone, timedelta
from pathlib import Path
from pymongo import MongoClient
from dotenv import dotenv_values

# ---- Env ----
FRONT_ENV = dotenv_values("/app/frontend/.env")
BACK_ENV = dotenv_values("/app/backend/.env")
BASE_URL = (FRONT_ENV.get("EXPO_PUBLIC_BACKEND_URL") or "").rstrip("/")
assert BASE_URL, "EXPO_PUBLIC_BACKEND_URL missing from /app/frontend/.env"
API = f"{BASE_URL}/api"

MONGO_URL = BACK_ENV["MONGO_URL"].strip('"')
DB_NAME = BACK_ENV["DB_NAME"].strip('"')
mc = MongoClient(MONGO_URL)
db = mc[DB_NAME]


# ---- Helpers ----
def _rand_phone():
    n = uuid.uuid4().int % 10_000_000_000
    s = str(n).zfill(10)
    if s[0] == "0":
        s = "9" + s[1:]
    return "+91" + s


def _seed_user(phone=None, role=None, name="TEST_seeded", upi_vpa=None):
    """Insert a user + a live session row directly into MongoDB. Returns (session_token, user_dict)."""
    phone = phone or _rand_phone()
    user_id = f"user_{uuid.uuid4().hex[:12]}"
    now = datetime.now(timezone.utc)
    # remove any prior user with this phone for idempotency
    db.users.delete_many({"phone": phone})
    doc = {
        "user_id": user_id,
        "phone": phone,
        "firebase_uid": f"test_fb_{uuid.uuid4().hex[:10]}",
        "name": name,
        "role": role,
        "linked_tenant_id": None,
        "linked_owner_id": None,
        "upi_vpa": upi_vpa,
        "created_at": now,
        "last_login": now,
    }
    db.users.insert_one(doc)
    session_token = f"sess_{uuid.uuid4().hex}{uuid.uuid4().hex}"
    db.user_sessions.insert_one({
        "session_token": session_token,
        "user_id": user_id,
        "expires_at": now + timedelta(days=1),
        "created_at": now,
    })
    doc.pop("_id", None)
    return session_token, doc


def _hdr(tok):
    return {"Authorization": f"Bearer {tok}"}


# ---------- Firebase /auth/firebase rejection ----------
class TestFirebaseEndpointRejects:
    def test_empty_body_422(self):
        r = requests.post(f"{API}/auth/firebase", json={})
        assert r.status_code == 422, r.text

    def test_garbage_token_401(self):
        r = requests.post(f"{API}/auth/firebase", json={"id_token": "garbage"})
        assert r.status_code == 401, r.text

    def test_three_part_bogus_jwt_401(self):
        r = requests.post(f"{API}/auth/firebase", json={"id_token": "a.b.c"})
        assert r.status_code == 401, r.text


# ---------- Removed dev-OTP endpoints ----------
class TestRemovedDevOtpEndpoints:
    def test_send_otp_gone(self):
        r = requests.post(f"{API}/auth/send-otp", json={"phone": "9876543210"})
        assert r.status_code in (404, 405), r.text

    def test_verify_otp_gone(self):
        r = requests.post(f"{API}/auth/verify-otp", json={"phone": "9876543210", "code": "123456"})
        assert r.status_code in (404, 405), r.text


# ---------- Authenticated endpoints via seeded session ----------
class TestSeededSessionAuth:
    def test_me_with_seeded_bearer(self):
        tok, user = _seed_user()
        r = requests.get(f"{API}/auth/me", headers=_hdr(tok))
        assert r.status_code == 200, r.text
        assert r.json()["user"]["user_id"] == user["user_id"]

    def test_missing_bearer_401(self):
        r = requests.get(f"{API}/auth/me")
        assert r.status_code == 401

    def test_invalid_bearer_401(self):
        r = requests.get(f"{API}/auth/me", headers=_hdr("sess_bogus"))
        assert r.status_code == 401

    def test_set_role_owner_and_profile_update(self):
        tok, user = _seed_user()
        r = requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        assert r.status_code == 200
        assert r.json()["user"]["role"] == "owner"
        # Second call must fail
        r2 = requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        assert r2.status_code == 400
        # profile PATCH
        p = requests.patch(f"{API}/auth/profile", json={"name": "TEST_Owner", "upi_vpa": "test@upi"}, headers=_hdr(tok))
        assert p.status_code == 200
        me = requests.get(f"{API}/auth/me", headers=_hdr(tok)).json()["user"]
        assert me["name"] == "TEST_Owner"
        assert me["upi_vpa"] == "test@upi"


# ---------- Auto-link on tenant create (existing user, role=null) ----------
class TestAutoLinkOnTenantCreate:
    def test_tenant_create_autolinks_existing_null_role_user(self):
        # Owner
        otok, _ = _seed_user(role="owner")
        # Pre-existing user with matching phone and role=null (would be created by Firebase login flow)
        tenant_phone = _rand_phone()
        ttok, tuser = _seed_user(phone=tenant_phone, role=None)
        # Owner adds tenant with that phone
        r = requests.post(f"{API}/tenants", json={
            "name": "TEST_AutoLink", "phone": tenant_phone, "room_number": "AL1",
            "monthly_rent": 6000, "rate_per_unit": 9,
        }, headers=_hdr(otok))
        assert r.status_code == 200, r.text
        tid = r.json()["tenant"]["tenant_id"]
        assert r.json()["tenant"]["linked_user_id"] == tuser["user_id"]
        # Verify the tenant user now has role=tenant and linked ids
        me = requests.get(f"{API}/auth/me", headers=_hdr(ttok)).json()["user"]
        assert me["role"] == "tenant"
        assert me["linked_tenant_id"] == tid


# ---------- Edit tenant rate preservation ----------
class TestEditTenantRate:
    def test_rate_change_only_affects_future(self):
        otok, _ = _seed_user(role="owner")
        c = requests.post(f"{API}/tenants", json={
            "name": "TEST_Rate", "phone": _rand_phone(), "room_number": "R1",
            "monthly_rent": 5000, "rate_per_unit": 8,
        }, headers=_hdr(otok))
        tid = c.json()["tenant"]["tenant_id"]
        e1 = requests.post(f"{API}/tenants/{tid}/electricity", json={"current_reading": 100, "amount_paid": 0}, headers=_hdr(otok))
        assert e1.json()["entry"]["rate_per_unit"] == 8
        p = requests.patch(f"{API}/tenants/{tid}", json={"rate_per_unit": 12}, headers=_hdr(otok))
        assert p.status_code == 200 and p.json()["tenant"]["rate_per_unit"] == 12
        e2 = requests.post(f"{API}/tenants/{tid}/electricity", json={"current_reading": 150, "amount_paid": 0}, headers=_hdr(otok))
        assert e2.json()["entry"]["rate_per_unit"] == 12
        entries = requests.get(f"{API}/tenants/{tid}/electricity", headers=_hdr(otok)).json()["entries"]
        old = [e for e in entries if e["current_reading"] == 100][0]
        assert old["rate_per_unit"] == 8, "Historical entry lost its original rate"


# ---------- Bills full flow ----------
class TestBillsFlow:
    def test_create_mark_paid_confirm(self):
        otok, ouser = _seed_user(role="owner")
        tphone = _rand_phone()
        # seed tenant-user first so auto-link fires on tenant create
        ttok, tuser = _seed_user(phone=tphone, role=None)
        c = requests.post(f"{API}/tenants", json={
            "name": "TEST_BillsFlow", "phone": tphone, "room_number": "B1",
            "monthly_rent": 4000, "rate_per_unit": 9,
        }, headers=_hdr(otok))
        tid = c.json()["tenant"]["tenant_id"]
        b = requests.post(f"{API}/tenants/{tid}/bills", json={
            "period_from": "2026-01-01", "period_to": "2026-01-31",
            "rent_amt": 4000, "late_fee": 100, "grace_period_days": 5,
        }, headers=_hdr(otok))
        assert b.status_code == 200
        bill_id = b.json()["bill"]["bill_id"]
        assert b.json()["bill"]["total_amt"] == 4100

        # GET bill
        g = requests.get(f"{API}/bills/{bill_id}", headers=_hdr(otok))
        assert g.status_code == 200 and g.json()["bill"]["bill_id"] == bill_id

        # Tenant marks paid
        mp = requests.post(f"{API}/bills/{bill_id}/mark-paid", headers=_hdr(ttok))
        assert mp.status_code == 200
        assert mp.json()["bill"]["payment_status"] == "marked_paid"

        # Owner confirms
        cf = requests.post(f"{API}/bills/{bill_id}/confirm", headers=_hdr(otok))
        assert cf.status_code == 200
        assert cf.json()["bill"]["payment_status"] == "confirmed"

        # Tenant notification for confirm exists
        n = requests.get(f"{API}/notifications", headers=_hdr(ttok)).json()
        assert any(x["type"] == "payment_confirmed" for x in n["notifications"])


# ---------- Electricity mark-paid ----------
class TestElectricityMarkPaid:
    def test_tenant_mark_paid_flow(self):
        otok, _ = _seed_user(role="owner")
        tphone = _rand_phone()
        ttok, _ = _seed_user(phone=tphone, role=None)
        c = requests.post(f"{API}/tenants", json={
            "name": "TEST_ElecMP", "phone": tphone, "room_number": "E1",
            "monthly_rent": 5000, "rate_per_unit": 10,
        }, headers=_hdr(otok))
        tid = c.json()["tenant"]["tenant_id"]
        requests.post(f"{API}/tenants/{tid}/electricity", json={"current_reading": 50, "amount_paid": 0}, headers=_hdr(otok))
        # Owner cannot mark paid
        r = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(otok))
        assert r.status_code == 403
        # Tenant marks paid
        r = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(ttok))
        assert r.status_code == 200
        entry = r.json()["entry"]
        assert entry["outstanding"] == 0 and entry["units_consumed"] == 0 and entry["amount_paid"] > 0
        # Second call fails (nothing outstanding)
        r2 = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(ttok))
        assert r2.status_code == 400


# ---------- Notifications / seed / logout ----------
class TestSeedAndNotifsAndLogout:
    def test_seed_and_read_all_and_logout(self):
        tok, _ = _seed_user()
        # seed/demo also promotes to owner
        r = requests.post(f"{API}/seed/demo", headers=_hdr(tok))
        assert r.status_code == 200 and r.json()["seeded_tenants"] == 3
        t = requests.get(f"{API}/tenants", headers=_hdr(tok))
        phones = sorted(x["phone"] for x in t.json()["tenants"])
        for want in ("+919000000101", "+919000000102", "+919000000103"):
            assert want in phones
        # notifications read-all
        r = requests.post(f"{API}/notifications/read-all", headers=_hdr(tok))
        assert r.status_code == 200
        # logout invalidates session
        lo = requests.post(f"{API}/auth/logout", headers=_hdr(tok))
        assert lo.status_code == 200
        me = requests.get(f"{API}/auth/me", headers=_hdr(tok))
        assert me.status_code == 401
