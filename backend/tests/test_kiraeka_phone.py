"""KiraeKa backend tests: phone+OTP, edit tenant (rate history), electricity mark-paid, tenant lifecycle."""
import os
import time
import uuid
import pytest
import requests
from pathlib import Path

# Load EXPO_PUBLIC_BACKEND_URL from frontend/.env
FRONT_ENV = Path("/app/frontend/.env")
BASE_URL = None
for line in FRONT_ENV.read_text().splitlines():
    if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
        BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")
        break
assert BASE_URL, "EXPO_PUBLIC_BACKEND_URL missing"
API = f"{BASE_URL}/api"
SHORTCUT = "123456"


def _rand_phone():
    n = uuid.uuid4().int % 10_000_000_000
    # Ensure 10 digits, first digit not 0
    s = str(n).zfill(10)
    if s[0] == "0":
        s = "9" + s[1:]
    return s


def _login(phone10=None):
    phone = phone10 or _rand_phone()
    r = requests.post(f"{API}/auth/send-otp", json={"phone": phone})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data.get("dev_otp"), "dev_otp missing"
    assert data.get("dev_shortcut") == SHORTCUT
    v = requests.post(f"{API}/auth/verify-otp", json={"phone": phone, "code": SHORTCUT})
    assert v.status_code == 200, v.text
    j = v.json()
    return j["session_token"], j["user"], data


def _hdr(tok):
    return {"Authorization": f"Bearer {tok}"}


# ---------- Phone + OTP flow ----------
class TestPhoneOtp:
    def test_send_otp_returns_dev_otp(self):
        phone = _rand_phone()
        r = requests.post(f"{API}/auth/send-otp", json={"phone": phone})
        assert r.status_code == 200
        j = r.json()
        assert j["sent"] is True
        assert j["dev_otp"] and len(j["dev_otp"]) == 6
        assert j["dev_shortcut"] == SHORTCUT
        assert j["phone"].startswith("+91")

    def test_verify_wrong_code_fails(self):
        phone = _rand_phone()
        requests.post(f"{API}/auth/send-otp", json={"phone": phone})
        r = requests.post(f"{API}/auth/verify-otp", json={"phone": phone, "code": "000000"})
        assert r.status_code == 400

    def test_verify_with_shortcut(self):
        phone = _rand_phone()
        requests.post(f"{API}/auth/send-otp", json={"phone": phone})
        r = requests.post(f"{API}/auth/verify-otp", json={"phone": phone, "code": SHORTCUT})
        assert r.status_code == 200
        assert "session_token" in r.json()

    def test_verify_with_real_dev_otp(self):
        phone = _rand_phone()
        s = requests.post(f"{API}/auth/send-otp", json={"phone": phone}).json()
        r = requests.post(f"{API}/auth/verify-otp", json={"phone": phone, "code": s["dev_otp"]})
        assert r.status_code == 200

    def test_me_with_bearer(self):
        tok, user, _ = _login()
        r = requests.get(f"{API}/auth/me", headers=_hdr(tok))
        assert r.status_code == 200
        assert r.json()["user"]["user_id"] == user["user_id"]

    def test_set_role_twice_400(self):
        tok, _, _ = _login()
        r1 = requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        assert r1.status_code == 200
        r2 = requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        assert r2.status_code == 400

    def test_seed_returns_3_tenants(self):
        tok, _, _ = _login()
        requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        r = requests.post(f"{API}/seed/demo", headers=_hdr(tok))
        assert r.status_code == 200
        assert r.json()["seeded_tenants"] == 3
        t = requests.get(f"{API}/tenants", headers=_hdr(tok))
        phones = sorted([x["phone"] for x in t.json()["tenants"]])
        assert "+919000000101" in phones
        assert "+919000000102" in phones
        assert "+919000000103" in phones


# ---------- Edit tenant + rate historical preservation ----------
class TestEditTenantRate:
    def test_patch_updates_and_rate_only_affects_future(self):
        tok, _, _ = _login()
        requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(tok))
        tenant_phone = _rand_phone()
        create = requests.post(f"{API}/tenants", json={
            "name": "TEST_Rate", "phone": tenant_phone, "room_number": "R1",
            "monthly_rent": 5000, "rate_per_unit": 8,
        }, headers=_hdr(tok))
        assert create.status_code == 200
        tid = create.json()["tenant"]["tenant_id"]

        # Create initial reading at rate 8
        e1 = requests.post(f"{API}/tenants/{tid}/electricity", json={
            "current_reading": 100, "amount_paid": 0
        }, headers=_hdr(tok))
        assert e1.status_code == 200
        assert e1.json()["entry"]["rate_per_unit"] == 8

        # PATCH: update all fields, especially rate 8->12
        p = requests.patch(f"{API}/tenants/{tid}", json={
            "name": "TEST_Rate2", "monthly_rent": 6000, "rate_per_unit": 12,
            "room_number": "R2",
        }, headers=_hdr(tok))
        assert p.status_code == 200
        upd = p.json()["tenant"]
        assert upd["name"] == "TEST_Rate2"
        assert upd["monthly_rent"] == 6000
        assert upd["rate_per_unit"] == 12
        assert upd["room_number"] == "R2"

        # New reading uses NEW rate 12
        e2 = requests.post(f"{API}/tenants/{tid}/electricity", json={
            "current_reading": 150, "amount_paid": 0
        }, headers=_hdr(tok))
        assert e2.status_code == 200
        assert e2.json()["entry"]["rate_per_unit"] == 12

        # List and verify OLD entry retains rate 8
        lst = requests.get(f"{API}/tenants/{tid}/electricity", headers=_hdr(tok))
        entries = lst.json()["entries"]
        # Sorted by created_at desc; first entry (with reading 100) should still have rate 8
        old = [e for e in entries if e["current_reading"] == 100][0]
        new = [e for e in entries if e["current_reading"] == 150][0]
        assert old["rate_per_unit"] == 8, "Old electricity entry lost original rate!"
        assert new["rate_per_unit"] == 12


# ---------- Electricity mark-paid ----------
class TestElectricityMarkPaid:
    def _setup_owner_tenant(self):
        # Owner
        otok, _, _ = _login()
        requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(otok))
        # Tenant phone
        tphone = _rand_phone()
        c = requests.post(f"{API}/tenants", json={
            "name": "TEST_MP", "phone": tphone, "room_number": "MP1",
            "monthly_rent": 5000, "rate_per_unit": 10,
        }, headers=_hdr(otok))
        tid = c.json()["tenant"]["tenant_id"]
        # Create outstanding electricity
        requests.post(f"{API}/tenants/{tid}/electricity", json={
            "current_reading": 50, "amount_paid": 0
        }, headers=_hdr(otok))
        # Tenant login (auto-link)
        ttok, tuser, _ = _login(tphone)
        return otok, ttok, tuser, tid

    def test_owner_cannot_mark_paid_403(self):
        otok, _, _, tid = self._setup_owner_tenant()
        r = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(otok))
        assert r.status_code == 403

    def test_mark_paid_success_and_notification(self):
        otok, ttok, tuser, tid = self._setup_owner_tenant()
        assert tuser.get("linked_tenant_id") == tid
        r = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(ttok))
        assert r.status_code == 200, r.text
        entry = r.json()["entry"]
        assert entry["outstanding"] == 0
        assert entry["units_consumed"] == 0
        assert entry["amount_paid"] > 0

        # Second call fails since outstanding==0
        r2 = requests.post(f"{API}/tenants/{tid}/electricity/mark-paid", headers=_hdr(ttok))
        assert r2.status_code == 400

        # Owner notification
        n = requests.get(f"{API}/notifications", headers=_hdr(otok))
        assert n.status_code == 200
        msgs = [x for x in n.json()["notifications"] if x["type"] == "electricity_marked_paid"]
        assert len(msgs) >= 1


# ---------- Full lifecycle ----------
class TestLifecycle:
    def test_full_owner_tenant_lifecycle(self):
        otok, _, _ = _login()
        requests.post(f"{API}/auth/set-role", json={"role": "owner"}, headers=_hdr(otok))
        tphone = _rand_phone()
        c = requests.post(f"{API}/tenants", json={
            "name": "TEST_Life", "phone": tphone, "room_number": "L1",
            "monthly_rent": 4000, "rate_per_unit": 9,
        }, headers=_hdr(otok))
        tid = c.json()["tenant"]["tenant_id"]

        # Owner creates bill
        b = requests.post(f"{API}/tenants/{tid}/bills", json={
            "period_from": "2026-01-01", "period_to": "2026-01-31",
            "rent_amt": 4000, "late_fee": 0, "grace_period_days": 5,
        }, headers=_hdr(otok))
        bill_id = b.json()["bill"]["bill_id"]

        # Tenant logs in - auto-link
        ttok, tuser, _ = _login(tphone)
        assert tuser["role"] == "tenant"
        assert tuser["linked_tenant_id"] == tid

        # Tenant reads
        assert requests.get(f"{API}/tenants/{tid}", headers=_hdr(ttok)).status_code == 200
        assert requests.get(f"{API}/tenants/{tid}/bills", headers=_hdr(ttok)).status_code == 200
        assert requests.get(f"{API}/tenants/{tid}/electricity", headers=_hdr(ttok)).status_code == 200

        # Tenant marks bill paid
        mp = requests.post(f"{API}/bills/{bill_id}/mark-paid", headers=_hdr(ttok))
        assert mp.status_code == 200
        assert mp.json()["bill"]["payment_status"] == "marked_paid"
