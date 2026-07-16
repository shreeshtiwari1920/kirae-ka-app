"""
KiraeKa backend — small-landlord rent + electricity tracker.
Emergent-managed Google Auth. MongoDB storage. FastAPI.
"""
from fastapi import FastAPI, APIRouter, Header, HTTPException, Request
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import uuid
import httpx
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Literal
from datetime import datetime, timezone, timedelta

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

app = FastAPI(title="KiraeKa API")
api = APIRouter(prefix="/api")

EMERGENT_SESSION_URL = "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data"


# ---------- Models ----------
class SessionRequest(BaseModel):
    session_id: str


class UserOut(BaseModel):
    user_id: str
    email: str
    name: str
    picture: Optional[str] = None
    role: Optional[Literal["owner", "tenant"]] = None
    linked_tenant_id: Optional[str] = None  # if role=tenant, points to the tenant slot
    linked_owner_id: Optional[str] = None
    upi_vpa: Optional[str] = None


class RoleSetRequest(BaseModel):
    role: Literal["owner", "tenant"]


class ProfileUpdate(BaseModel):
    name: Optional[str] = None
    upi_vpa: Optional[str] = None


class TenantCreate(BaseModel):
    name: str
    email: str
    room_number: str
    monthly_rent: float
    rate_per_unit: float


class TenantUpdate(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    room_number: Optional[str] = None
    monthly_rent: Optional[float] = None
    rate_per_unit: Optional[float] = None


class TenantOut(BaseModel):
    tenant_id: str
    owner_id: str
    name: str
    email: str
    room_number: str
    monthly_rent: float
    rate_per_unit: float
    status: str  # "invited" | "active"
    linked_user_id: Optional[str] = None
    created_at: datetime


class BillCreate(BaseModel):
    period_from: str  # ISO date "YYYY-MM-DD"
    period_to: str
    rent_amt: float
    late_fee: float = 0
    grace_period_days: int = 5


class BillOut(BaseModel):
    bill_id: str
    tenant_id: str
    owner_id: str
    period_from: str
    period_to: str
    rent_amt: float
    late_fee: float
    total_amt: float
    grace_period_days: int
    payment_status: Literal["pending", "marked_paid", "confirmed", "paid_online"]
    created_at: datetime
    marked_paid_at: Optional[datetime] = None
    confirmed_at: Optional[datetime] = None
    paid_at: Optional[datetime] = None
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None


class ElectricityCreate(BaseModel):
    current_reading: float
    amount_paid: float = 0
    note: Optional[str] = None


class ElectricityOut(BaseModel):
    entry_id: str
    tenant_id: str
    owner_id: str
    previous_reading: float
    current_reading: float
    units_consumed: float
    rate_per_unit: float
    bill_amount: float
    amount_paid: float
    outstanding: float  # running outstanding after this entry
    created_at: datetime
    note: Optional[str] = None


class NotificationOut(BaseModel):
    notif_id: str
    user_id: str
    message: str
    type: str
    read: bool
    created_at: datetime


# ---------- Helpers ----------
def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def make_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


async def get_user_by_token(session_token: Optional[str]) -> dict:
    if not session_token:
        raise HTTPException(status_code=401, detail="Missing bearer token")
    sess = await db.user_sessions.find_one({"session_token": session_token}, {"_id": 0})
    if not sess:
        raise HTTPException(status_code=401, detail="Invalid session")
    exp = sess.get("expires_at")
    if exp and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp and exp < now_utc():
        raise HTTPException(status_code=401, detail="Session expired")
    user = await db.users.find_one({"user_id": sess["user_id"]}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def parse_bearer(auth_header: Optional[str]) -> Optional[str]:
    if not auth_header:
        return None
    if auth_header.lower().startswith("bearer "):
        return auth_header.split(" ", 1)[1].strip()
    return auth_header.strip()


async def add_notification(user_id: str, message: str, ntype: str):
    doc = {
        "notif_id": make_id("notif"),
        "user_id": user_id,
        "message": message,
        "type": ntype,
        "read": False,
        "created_at": now_utc(),
    }
    await db.notifications.insert_one(doc)


def user_to_out(u: dict) -> dict:
    return {
        "user_id": u["user_id"],
        "email": u["email"],
        "name": u.get("name", ""),
        "picture": u.get("picture"),
        "role": u.get("role"),
        "linked_tenant_id": u.get("linked_tenant_id"),
        "linked_owner_id": u.get("linked_owner_id"),
        "upi_vpa": u.get("upi_vpa"),
    }


# ---------- Auth ----------
@api.post("/auth/session")
async def create_session(payload: SessionRequest):
    """Exchange Emergent session_id for a session_token; upsert user."""
    async with httpx.AsyncClient(timeout=15) as hc:
        resp = await hc.get(
            EMERGENT_SESSION_URL,
            headers={"X-Session-ID": payload.session_id},
        )
    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid session_id")
    data = resp.json()
    email = data["email"].lower()
    name = data.get("name", email.split("@")[0])
    picture = data.get("picture")
    session_token = data["session_token"]

    # Upsert user by email
    existing = await db.users.find_one({"email": email}, {"_id": 0})
    if existing:
        user_id = existing["user_id"]
        await db.users.update_one(
            {"user_id": user_id},
            {"$set": {"name": name, "picture": picture, "last_login": now_utc()}},
        )
    else:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        # Auto-link check: any unclaimed tenant slot with matching email?
        tenant_slot = await db.tenants.find_one(
            {"email": email, "linked_user_id": None}, {"_id": 0}
        )
        role = None
        linked_tenant_id = None
        linked_owner_id = None
        if tenant_slot:
            role = "tenant"
            linked_tenant_id = tenant_slot["tenant_id"]
            linked_owner_id = tenant_slot["owner_id"]
            await db.tenants.update_one(
                {"tenant_id": tenant_slot["tenant_id"]},
                {"$set": {"linked_user_id": user_id, "status": "active"}},
            )
        await db.users.insert_one(
            {
                "user_id": user_id,
                "email": email,
                "name": name,
                "picture": picture,
                "role": role,
                "linked_tenant_id": linked_tenant_id,
                "linked_owner_id": linked_owner_id,
                "upi_vpa": None,
                "created_at": now_utc(),
                "last_login": now_utc(),
            }
        )

    # Store session
    await db.user_sessions.update_one(
        {"session_token": session_token},
        {
            "$set": {
                "session_token": session_token,
                "user_id": user_id,
                "expires_at": now_utc() + timedelta(days=7),
                "created_at": now_utc(),
            }
        },
        upsert=True,
    )
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0})
    return {"session_token": session_token, "user": user_to_out(user)}


@api.get("/auth/me")
async def get_me(authorization: Optional[str] = Header(None)):
    token = parse_bearer(authorization)
    user = await get_user_by_token(token)
    return {"user": user_to_out(user)}


@api.post("/auth/logout")
async def logout(authorization: Optional[str] = Header(None)):
    token = parse_bearer(authorization)
    if token:
        await db.user_sessions.delete_one({"session_token": token})
    return {"ok": True}


@api.post("/auth/set-role")
async def set_role(payload: RoleSetRequest, authorization: Optional[str] = Header(None)):
    """Called once after login when user has no role. Owner => become owner; Tenant => try auto-link by email."""
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role"):
        raise HTTPException(status_code=400, detail="Role already set")

    if payload.role == "owner":
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"role": "owner"}})
    else:
        # tenant: try link
        slot = await db.tenants.find_one(
            {"email": user["email"], "linked_user_id": None}, {"_id": 0}
        )
        if not slot:
            raise HTTPException(
                status_code=404,
                detail="No tenant invitation found for your email. Ask your owner to add you first.",
            )
        await db.tenants.update_one(
            {"tenant_id": slot["tenant_id"]},
            {"$set": {"linked_user_id": user["user_id"], "status": "active"}},
        )
        await db.users.update_one(
            {"user_id": user["user_id"]},
            {
                "$set": {
                    "role": "tenant",
                    "linked_tenant_id": slot["tenant_id"],
                    "linked_owner_id": slot["owner_id"],
                }
            },
        )
    user = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    return {"user": user_to_out(user)}


@api.patch("/auth/profile")
async def update_profile(payload: ProfileUpdate, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    updates = {k: v for k, v in payload.dict(exclude_none=True).items()}
    if updates:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": updates})
    user = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    return {"user": user_to_out(user)}


# ---------- Tenants (owner) ----------
@api.get("/tenants")
async def list_tenants(authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role") != "owner":
        raise HTTPException(status_code=403, detail="Owner only")
    tenants = await db.tenants.find({"owner_id": user["user_id"]}, {"_id": 0}).sort(
        "created_at", 1
    ).to_list(200)
    # Attach pending totals
    for t in tenants:
        t["pending_amount"] = await _tenant_pending_amount(t["tenant_id"])
    return {"tenants": tenants}


async def _tenant_pending_amount(tenant_id: str) -> float:
    pending_bills = await db.bills.find(
        {"tenant_id": tenant_id, "payment_status": {"$in": ["pending", "marked_paid"]}},
        {"_id": 0},
    ).to_list(500)
    rent_pending = sum(b["total_amt"] for b in pending_bills)
    # electricity outstanding = last electricity entry's outstanding (running)
    last_e = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort(
        "created_at", -1
    ).to_list(1)
    e_out = last_e[0]["outstanding"] if last_e else 0
    return round(rent_pending + e_out, 2)


@api.post("/tenants")
async def create_tenant(payload: TenantCreate, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role") != "owner":
        raise HTTPException(status_code=403, detail="Owner only")
    email = payload.email.lower()
    tenant_id = make_id("tenant")
    # Check if a user with this email already exists — auto-link
    existing_user = await db.users.find_one({"email": email}, {"_id": 0})
    linked_user_id = None
    status = "invited"
    if existing_user and not existing_user.get("role"):
        # Auto-link now
        linked_user_id = existing_user["user_id"]
        status = "active"
        await db.users.update_one(
            {"user_id": existing_user["user_id"]},
            {
                "$set": {
                    "role": "tenant",
                    "linked_tenant_id": tenant_id,
                    "linked_owner_id": user["user_id"],
                }
            },
        )
    doc = {
        "tenant_id": tenant_id,
        "owner_id": user["user_id"],
        "name": payload.name,
        "email": email,
        "room_number": payload.room_number,
        "monthly_rent": payload.monthly_rent,
        "rate_per_unit": payload.rate_per_unit,
        "status": status,
        "linked_user_id": linked_user_id,
        "created_at": now_utc(),
    }
    await db.tenants.insert_one(doc)
    doc.pop("_id", None)
    return {"tenant": doc}


@api.get("/tenants/{tenant_id}")
async def get_tenant(tenant_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tenant not found")
    # Access control: owner of the tenant, or the linked tenant themselves
    if user["user_id"] != t["owner_id"] and user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    t["pending_amount"] = await _tenant_pending_amount(tenant_id)
    return {"tenant": t}


@api.patch("/tenants/{tenant_id}")
async def update_tenant(
    tenant_id: str, payload: TenantUpdate, authorization: Optional[str] = Header(None)
):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    updates = {k: v for k, v in payload.dict(exclude_none=True).items()}
    if "email" in updates:
        updates["email"] = updates["email"].lower()
    if updates:
        await db.tenants.update_one({"tenant_id": tenant_id}, {"$set": updates})
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    return {"tenant": t}


@api.delete("/tenants/{tenant_id}")
async def delete_tenant(tenant_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    # Cascade
    await db.bills.delete_many({"tenant_id": tenant_id})
    await db.electricity.delete_many({"tenant_id": tenant_id})
    await db.tenants.delete_one({"tenant_id": tenant_id})
    # Unlink user if any
    if t.get("linked_user_id"):
        await db.users.update_one(
            {"user_id": t["linked_user_id"]},
            {"$set": {"role": None, "linked_tenant_id": None, "linked_owner_id": None}},
        )
    return {"ok": True}


# ---------- Bills ----------
@api.get("/tenants/{tenant_id}/bills")
async def list_bills(tenant_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tenant not found")
    if user["user_id"] != t["owner_id"] and user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    bills = await db.bills.find({"tenant_id": tenant_id}, {"_id": 0}).sort(
        "created_at", -1
    ).to_list(500)
    return {"bills": bills}


@api.post("/tenants/{tenant_id}/bills")
async def create_bill(
    tenant_id: str, payload: BillCreate, authorization: Optional[str] = Header(None)
):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    bill_id = make_id("bill")
    total = round(payload.rent_amt + payload.late_fee, 2)
    doc = {
        "bill_id": bill_id,
        "tenant_id": tenant_id,
        "owner_id": user["user_id"],
        "period_from": payload.period_from,
        "period_to": payload.period_to,
        "rent_amt": payload.rent_amt,
        "late_fee": payload.late_fee,
        "total_amt": total,
        "grace_period_days": payload.grace_period_days,
        "payment_status": "pending",
        "created_at": now_utc(),
        "marked_paid_at": None,
        "confirmed_at": None,
        "paid_at": None,
        "razorpay_order_id": None,
        "razorpay_payment_id": None,
    }
    await db.bills.insert_one(doc)
    doc.pop("_id", None)
    # Notify tenant if linked
    if t.get("linked_user_id"):
        await add_notification(
            t["linked_user_id"],
            f"New rent bill: ₹{total} for {payload.period_from} to {payload.period_to}",
            "bill_created",
        )
    return {"bill": doc}


@api.get("/bills/{bill_id}")
async def get_bill(bill_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Bill not found")
    t = await db.tenants.find_one({"tenant_id": b["tenant_id"]}, {"_id": 0})
    if user["user_id"] != b["owner_id"] and user["user_id"] != (t or {}).get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    return {"bill": b, "tenant": t, "owner_vpa": (await db.users.find_one({"user_id": b["owner_id"]}, {"_id": 0}) or {}).get("upi_vpa")}


@api.delete("/bills/{bill_id}")
async def delete_bill(bill_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b or b["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    await db.bills.delete_one({"bill_id": bill_id})
    return {"ok": True}


@api.post("/bills/{bill_id}/mark-paid")
async def tenant_mark_paid(bill_id: str, authorization: Optional[str] = Header(None)):
    """Tenant reports 'I've paid via UPI' (Path A)."""
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Bill not found")
    t = await db.tenants.find_one({"tenant_id": b["tenant_id"]}, {"_id": 0})
    if user["user_id"] != (t or {}).get("linked_user_id"):
        raise HTTPException(403, "Tenant only")
    if b["payment_status"] not in ("pending",):
        raise HTTPException(400, f"Cannot mark paid — status is {b['payment_status']}")
    await db.bills.update_one(
        {"bill_id": bill_id},
        {"$set": {"payment_status": "marked_paid", "marked_paid_at": now_utc()}},
    )
    await add_notification(
        b["owner_id"],
        f"{user.get('name', 'Tenant')} marked ₹{b['total_amt']} as paid — please confirm.",
        "payment_marked",
    )
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    return {"bill": b}


@api.post("/bills/{bill_id}/confirm")
async def owner_confirm(bill_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b or b["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Owner only")
    if b["payment_status"] not in ("marked_paid", "pending"):
        raise HTTPException(400, f"Cannot confirm — status is {b['payment_status']}")
    await db.bills.update_one(
        {"bill_id": bill_id},
        {"$set": {"payment_status": "confirmed", "confirmed_at": now_utc()}},
    )
    t = await db.tenants.find_one({"tenant_id": b["tenant_id"]}, {"_id": 0})
    if t and t.get("linked_user_id"):
        await add_notification(
            t["linked_user_id"],
            f"Your payment of ₹{b['total_amt']} has been confirmed.",
            "payment_confirmed",
        )
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    return {"bill": b}


@api.post("/bills/{bill_id}/pay-online-stub")
async def pay_online_stub(bill_id: str, authorization: Optional[str] = Header(None)):
    """STUB for Razorpay Path B — fake-success until real keys provided."""
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Bill not found")
    t = await db.tenants.find_one({"tenant_id": b["tenant_id"]}, {"_id": 0})
    if user["user_id"] != (t or {}).get("linked_user_id"):
        raise HTTPException(403, "Tenant only")
    if b["payment_status"] in ("confirmed", "paid_online"):
        raise HTTPException(400, "Already paid")
    fake_order = f"order_stub_{uuid.uuid4().hex[:10]}"
    fake_payment = f"pay_stub_{uuid.uuid4().hex[:10]}"
    await db.bills.update_one(
        {"bill_id": bill_id},
        {
            "$set": {
                "payment_status": "paid_online",
                "razorpay_order_id": fake_order,
                "razorpay_payment_id": fake_payment,
                "paid_at": now_utc(),
            }
        },
    )
    await add_notification(
        b["owner_id"],
        f"₹{b['total_amt']} received online from {user.get('name', 'Tenant')} (STUB).",
        "payment_online",
    )
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    return {"bill": b, "stub": True, "message": "Razorpay not yet configured — this is a fake success for demo."}


# ---------- Electricity ----------
@api.get("/tenants/{tenant_id}/electricity")
async def list_electricity(tenant_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tenant not found")
    if user["user_id"] != t["owner_id"] and user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    entries = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort(
        "created_at", -1
    ).to_list(500)
    return {"entries": entries}


@api.post("/tenants/{tenant_id}/electricity")
async def create_electricity(
    tenant_id: str,
    payload: ElectricityCreate,
    authorization: Optional[str] = Header(None),
):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    last = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort(
        "created_at", -1
    ).to_list(1)
    prev_reading = last[0]["current_reading"] if last else 0
    prev_outstanding = last[0]["outstanding"] if last else 0
    units = max(payload.current_reading - prev_reading, 0)
    bill_amt = round(units * t["rate_per_unit"], 2)
    outstanding = round(prev_outstanding + bill_amt - payload.amount_paid, 2)
    entry_id = make_id("elec")
    doc = {
        "entry_id": entry_id,
        "tenant_id": tenant_id,
        "owner_id": user["user_id"],
        "previous_reading": prev_reading,
        "current_reading": payload.current_reading,
        "units_consumed": units,
        "rate_per_unit": t["rate_per_unit"],
        "bill_amount": bill_amt,
        "amount_paid": payload.amount_paid,
        "outstanding": outstanding,
        "note": payload.note,
        "created_at": now_utc(),
    }
    await db.electricity.insert_one(doc)
    doc.pop("_id", None)
    if t.get("linked_user_id"):
        await add_notification(
            t["linked_user_id"],
            f"Electricity: {units} units consumed at ₹{t['rate_per_unit']}/u — bill ₹{bill_amt}, outstanding ₹{outstanding}.",
            "electricity_updated",
        )
    return {"entry": doc}


# ---------- Notifications ----------
@api.get("/notifications")
async def list_notifications(authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    notifs = await db.notifications.find({"user_id": user["user_id"]}, {"_id": 0}).sort(
        "created_at", -1
    ).to_list(200)
    unread = sum(1 for n in notifs if not n["read"])
    return {"notifications": notifs, "unread_count": unread}


@api.post("/notifications/read-all")
async def read_all(authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    await db.notifications.update_many({"user_id": user["user_id"]}, {"$set": {"read": True}})
    return {"ok": True}


# ---------- Seed ----------
@api.post("/seed/demo")
async def seed_demo(authorization: Optional[str] = Header(None)):
    """Seed demo tenants + bills + electricity for the calling owner user."""
    user = await get_user_by_token(parse_bearer(authorization))
    # Force role=owner for seed
    if user.get("role") != "owner":
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"role": "owner"}})
    if not user.get("upi_vpa"):
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"upi_vpa": "demo@upi"}})
    # Wipe prior demo data for this owner
    await db.tenants.delete_many({"owner_id": user["user_id"], "demo": True})

    demo_tenants = [
        {"name": "Rahul Sharma", "email": "rahul.demo@kiraeka.test", "room_number": "101", "monthly_rent": 9000, "rate_per_unit": 8},
        {"name": "Priya Iyer", "email": "priya.demo@kiraeka.test", "room_number": "102", "monthly_rent": 8500, "rate_per_unit": 8},
        {"name": "Amit Verma", "email": "amit.demo@kiraeka.test", "room_number": "201", "monthly_rent": 10500, "rate_per_unit": 8.5},
    ]
    for td in demo_tenants:
        tenant_id = make_id("tenant")
        await db.tenants.insert_one({
            "tenant_id": tenant_id,
            "owner_id": user["user_id"],
            **td,
            "status": "invited",
            "linked_user_id": None,
            "demo": True,
            "created_at": now_utc(),
        })
        # One pending bill for each
        bill_id = make_id("bill")
        await db.bills.insert_one({
            "bill_id": bill_id,
            "tenant_id": tenant_id,
            "owner_id": user["user_id"],
            "period_from": "2026-05-01",
            "period_to": "2026-05-31",
            "rent_amt": td["monthly_rent"],
            "late_fee": 0,
            "total_amt": td["monthly_rent"],
            "grace_period_days": 5,
            "payment_status": "pending",
            "created_at": now_utc(),
            "marked_paid_at": None,
            "confirmed_at": None,
            "paid_at": None,
            "razorpay_order_id": None,
            "razorpay_payment_id": None,
        })
        # One confirmed bill for history
        await db.bills.insert_one({
            "bill_id": make_id("bill"),
            "tenant_id": tenant_id,
            "owner_id": user["user_id"],
            "period_from": "2026-04-01",
            "period_to": "2026-04-30",
            "rent_amt": td["monthly_rent"],
            "late_fee": 0,
            "total_amt": td["monthly_rent"],
            "grace_period_days": 5,
            "payment_status": "confirmed",
            "created_at": now_utc() - timedelta(days=30),
            "marked_paid_at": now_utc() - timedelta(days=28),
            "confirmed_at": now_utc() - timedelta(days=27),
            "paid_at": None,
            "razorpay_order_id": None,
            "razorpay_payment_id": None,
        })
        # Electricity entry
        await db.electricity.insert_one({
            "entry_id": make_id("elec"),
            "tenant_id": tenant_id,
            "owner_id": user["user_id"],
            "previous_reading": 0,
            "current_reading": 45,
            "units_consumed": 45,
            "rate_per_unit": td["rate_per_unit"],
            "bill_amount": round(45 * td["rate_per_unit"], 2),
            "amount_paid": 0,
            "outstanding": round(45 * td["rate_per_unit"], 2),
            "note": "Initial reading",
            "created_at": now_utc() - timedelta(days=2),
        })
    return {"ok": True, "seeded_tenants": len(demo_tenants)}


@api.get("/")
async def root():
    return {"service": "KiraeKa", "status": "ok"}


# ---------- Startup ----------
@app.on_event("startup")
async def startup():
    await db.users.create_index("email", unique=True)
    await db.users.create_index("user_id", unique=True)
    await db.user_sessions.create_index("session_token", unique=True)
    await db.user_sessions.create_index("user_id")
    await db.user_sessions.create_index("expires_at", expireAfterSeconds=0)
    await db.tenants.create_index("owner_id")
    await db.tenants.create_index("tenant_id", unique=True)
    await db.tenants.create_index("email")
    await db.bills.create_index("tenant_id")
    await db.bills.create_index("bill_id", unique=True)
    await db.electricity.create_index("tenant_id")
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])


@app.on_event("shutdown")
async def shutdown():
    client.close()


app.include_router(api)
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("kiraeka")
