"""KiraeKa backend integration tests via direct MongoDB session seeding."""
import os
import uuid
from datetime import datetime, timezone, timedelta
import pytest
import requests
from pymongo import MongoClient
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path("/app/backend/.env"))
load_dotenv(Path("/app/frontend/.env"))

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]

mongo = MongoClient(MONGO_URL)
db = mongo[DB_NAME]


def _seed_user(email_prefix="owner"):
    uid = f"user_{uuid.uuid4().hex[:12]}"
    email = f"test_{email_prefix}_{uuid.uuid4().hex[:6]}@kiraeka.test"
    token = f"tok_{uuid.uuid4().hex}"
    db.users.insert_one({
        "user_id": uid, "email": email, "name": f"Test {email_prefix}",
        "picture": None, "role": None, "linked_tenant_id": None,
        "linked_owner_id": None, "upi_vpa": None,
        "created_at": datetime.now(timezone.utc),
        "last_login": datetime.now(timezone.utc),
    })
    db.user_sessions.insert_one({
        "session_token": token, "user_id": uid,
        "expires_at": datetime.now(timezone.utc) + timedelta(days=7),
        "created_at": datetime.now(timezone.utc),
    })
    return uid, email, token


def _h(token):
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def owner():
    uid, email, tok = _seed_user("owner")
    yield {"uid": uid, "email": email, "tok": tok}
    # cleanup
    db.users.delete_one({"user_id": uid})
    db.user_sessions.delete_many({"user_id": uid})
    db.tenants.delete_many({"owner_id": uid})
    db.bills.delete_many({"owner_id": uid})
    db.electricity.delete_many({"owner_id": uid})
    db.notifications.delete_many({"user_id": uid})


# ---- Auth negatives ----
def test_session_bogus_401():
    r = requests.post(f"{BASE_URL}/api/auth/session", json={"session_id": "bogus_xyz_" + uuid.uuid4().hex}, timeout=20)
    assert r.status_code == 401, r.text


def test_me_no_header_401():
    r = requests.get(f"{BASE_URL}/api/auth/me", timeout=20)
    assert r.status_code == 401


def test_me_with_token(owner):
    r = requests.get(f"{BASE_URL}/api/auth/me", headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    assert r.json()["user"]["email"] == owner["email"]


# ---- Owner flow ----
def test_set_role_owner(owner):
    r = requests.post(f"{BASE_URL}/api/auth/set-role", json={"role": "owner"}, headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    assert r.json()["user"]["role"] == "owner"


def test_seed_demo(owner):
    r = requests.post(f"{BASE_URL}/api/seed/demo", headers=_h(owner["tok"]), timeout=30)
    assert r.status_code == 200
    assert r.json()["seeded_tenants"] == 3


def test_list_tenants_has_pending(owner):
    r = requests.get(f"{BASE_URL}/api/tenants", headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    ts = r.json()["tenants"]
    assert len(ts) >= 3
    assert all(t.get("pending_amount", 0) > 0 for t in ts[:3])


def test_create_tenant_and_get(owner):
    payload = {"name": "New T", "email": f"TEST_new_{uuid.uuid4().hex[:6]}@x.test",
               "room_number": "999", "monthly_rent": 5000, "rate_per_unit": 7}
    r = requests.post(f"{BASE_URL}/api/tenants", json=payload, headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    tid = r.json()["tenant"]["tenant_id"]
    owner["new_tid"] = tid
    r2 = requests.get(f"{BASE_URL}/api/tenants/{tid}", headers=_h(owner["tok"]), timeout=20)
    assert r2.status_code == 200
    assert "pending_amount" in r2.json()["tenant"]


def test_bill_create_get_confirm(owner):
    tid = owner["new_tid"]
    r = requests.post(f"{BASE_URL}/api/tenants/{tid}/bills",
                      json={"period_from": "2026-01-01", "period_to": "2026-01-31",
                            "rent_amt": 5000, "late_fee": 100}, headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    bill = r.json()["bill"]
    assert bill["total_amt"] == 5100
    bid = bill["bill_id"]
    owner["bid"] = bid
    r2 = requests.get(f"{BASE_URL}/api/tenants/{tid}/bills", headers=_h(owner["tok"]), timeout=20)
    assert r2.status_code == 200 and any(b["bill_id"] == bid for b in r2.json()["bills"])
    r3 = requests.get(f"{BASE_URL}/api/bills/{bid}", headers=_h(owner["tok"]), timeout=20)
    assert r3.status_code == 200
    r4 = requests.post(f"{BASE_URL}/api/bills/{bid}/confirm", headers=_h(owner["tok"]), timeout=20)
    assert r4.status_code == 200
    assert r4.json()["bill"]["payment_status"] == "confirmed"
    assert r4.json()["bill"]["confirmed_at"] is not None
    # idempotency: confirm again should 400
    r5 = requests.post(f"{BASE_URL}/api/bills/{bid}/confirm", headers=_h(owner["tok"]), timeout=20)
    assert r5.status_code == 400


def test_electricity_math(owner):
    tid = owner["new_tid"]
    # rate_per_unit=7, previous=0, current=50 -> units=50, bill=350
    r = requests.post(f"{BASE_URL}/api/tenants/{tid}/electricity",
                      json={"current_reading": 50, "amount_paid": 100}, headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    e = r.json()["entry"]
    assert e["units_consumed"] == 50
    assert e["bill_amount"] == 350.0
    assert e["outstanding"] == 250.0


def test_notifications(owner):
    r = requests.get(f"{BASE_URL}/api/notifications", headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    assert "notifications" in r.json()


def test_delete_cascade(owner):
    tid = owner["new_tid"]
    r = requests.delete(f"{BASE_URL}/api/tenants/{tid}", headers=_h(owner["tok"]), timeout=20)
    assert r.status_code == 200
    assert db.bills.count_documents({"tenant_id": tid}) == 0
    assert db.electricity.count_documents({"tenant_id": tid}) == 0
    assert db.tenants.count_documents({"tenant_id": tid}) == 0


# ---- Two-user flow ----
@pytest.fixture(scope="module")
def tenant_user_and_owner():
    o_uid, o_email, o_tok = _seed_user("owner2")
    # set role owner
    requests.post(f"{BASE_URL}/api/auth/set-role", json={"role": "owner"}, headers=_h(o_tok), timeout=20)
    # seed tenant user without role
    t_uid, t_email, t_tok = _seed_user("tenant")
    # owner creates tenant slot with t_email
    r = requests.post(f"{BASE_URL}/api/tenants",
                      json={"name": "Linked T", "email": t_email, "room_number": "500",
                            "monthly_rent": 6000, "rate_per_unit": 8},
                      headers=_h(o_tok), timeout=20)
    tid = r.json()["tenant"]["tenant_id"]
    # since t_email user already exists role=None, auto-link should have occurred
    # verify by set-role tenant call — role may already be tenant; then set-role should 400
    yield {"o_uid": o_uid, "o_tok": o_tok, "t_uid": t_uid, "t_tok": t_tok, "tid": tid, "t_email": t_email}
    for uid in (o_uid, t_uid):
        db.users.delete_one({"user_id": uid})
        db.user_sessions.delete_many({"user_id": uid})
    db.tenants.delete_many({"owner_id": o_uid})
    db.bills.delete_many({"owner_id": o_uid})
    db.electricity.delete_many({"owner_id": o_uid})
    db.notifications.delete_many({"user_id": {"$in": [o_uid, t_uid]}})


def test_tenant_linked(tenant_user_and_owner):
    ctx = tenant_user_and_owner
    # user should now have role=tenant via auto-link in create_tenant
    r = requests.get(f"{BASE_URL}/api/auth/me", headers=_h(ctx["t_tok"]), timeout=20)
    assert r.status_code == 200
    u = r.json()["user"]
    assert u["role"] == "tenant"
    assert u["linked_tenant_id"] == ctx["tid"]


def test_mark_paid_confirm_flow(tenant_user_and_owner):
    ctx = tenant_user_and_owner
    # owner creates a bill
    r = requests.post(f"{BASE_URL}/api/tenants/{ctx['tid']}/bills",
                      json={"period_from": "2026-02-01", "period_to": "2026-02-28",
                            "rent_amt": 6000, "late_fee": 0}, headers=_h(ctx["o_tok"]), timeout=20)
    bid = r.json()["bill"]["bill_id"]
    # tenant mark paid
    r2 = requests.post(f"{BASE_URL}/api/bills/{bid}/mark-paid", headers=_h(ctx["t_tok"]), timeout=20)
    assert r2.status_code == 200
    assert r2.json()["bill"]["payment_status"] == "marked_paid"
    # owner should get notification
    n = requests.get(f"{BASE_URL}/api/notifications", headers=_h(ctx["o_tok"]), timeout=20).json()
    assert any("marked" in x["message"].lower() for x in n["notifications"])
    # owner confirms
    r3 = requests.post(f"{BASE_URL}/api/bills/{bid}/confirm", headers=_h(ctx["o_tok"]), timeout=20)
    assert r3.status_code == 200
    assert r3.json()["bill"]["payment_status"] == "confirmed"
    # tenant should get confirmed notification
    n2 = requests.get(f"{BASE_URL}/api/notifications", headers=_h(ctx["t_tok"]), timeout=20).json()
    assert any("confirmed" in x["message"].lower() for x in n2["notifications"])


def test_pay_online_stub(tenant_user_and_owner):
    ctx = tenant_user_and_owner
    r = requests.post(f"{BASE_URL}/api/tenants/{ctx['tid']}/bills",
                      json={"period_from": "2026-03-01", "period_to": "2026-03-31",
                            "rent_amt": 6000, "late_fee": 0}, headers=_h(ctx["o_tok"]), timeout=20)
    bid = r.json()["bill"]["bill_id"]
    r2 = requests.post(f"{BASE_URL}/api/bills/{bid}/pay-online-stub", headers=_h(ctx["t_tok"]), timeout=20)
    assert r2.status_code == 200
    j = r2.json()
    assert j["stub"] is True
    assert j["bill"]["payment_status"] == "paid_online"


# ---- Access control ----
def test_tenant_cannot_list_other_owner_tenants(tenant_user_and_owner, owner):
    # tenant role user calling /tenants should be 403 (owner-only)
    r = requests.get(f"{BASE_URL}/api/tenants", headers=_h(tenant_user_and_owner["t_tok"]), timeout=20)
    assert r.status_code == 403


def test_tenant_cannot_patch_others_tenant(tenant_user_and_owner, owner):
    # tenant tries to patch owner's demo tenant
    demo_tid = db.tenants.find_one({"owner_id": owner["uid"], "demo": True})["tenant_id"]
    r = requests.patch(f"{BASE_URL}/api/tenants/{demo_tid}", json={"name": "hack"},
                       headers=_h(tenant_user_and_owner["t_tok"]), timeout=20)
    assert r.status_code == 403


def test_owner_cannot_mark_paid(tenant_user_and_owner):
    ctx = tenant_user_and_owner
    # owner creates a bill then tries to mark-paid himself
    r = requests.post(f"{BASE_URL}/api/tenants/{ctx['tid']}/bills",
                      json={"period_from": "2026-06-01", "period_to": "2026-06-30",
                            "rent_amt": 100, "late_fee": 0}, headers=_h(ctx["o_tok"]), timeout=20)
    bid = r.json()["bill"]["bill_id"]
    r2 = requests.post(f"{BASE_URL}/api/bills/{bid}/mark-paid", headers=_h(ctx["o_tok"]), timeout=20)
    assert r2.status_code == 403
