"""
KiraeKa backend — small-landlord rent + electricity tracker.
Phone + OTP auth (DEV-MODE: OTP returned in response until real SMS gateway is wired).
MongoDB storage. FastAPI. No Razorpay — UPI deep link only.
"""
from fastapi import FastAPI, APIRouter, Header, HTTPException
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import re
import random
import logging
import uuid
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

# Universal dev-shortcut code that always verifies any phone number.
# Remove / disable this when wiring a real SMS gateway.
DEV_SHORTCUT_OTP = "123456"
OTP_TTL_MINUTES = 5


# ---------- Models ----------
class OtpSendRequest(BaseModel):
    phone: str


class OtpVerifyRequest(BaseModel):
    phone: str
    code: str


class RoleSetRequest(BaseModel):
    role: Literal["owner", "tenant"]


class ProfileUpdate(BaseModel):
    name: Optional[str] = None
    upi_vpa: Optional[str] = None


class TenantCreate(BaseModel):
    name: str
    phone: str
    room_number: str
    monthly_rent: float
    rate_per_unit: float


class TenantUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    room_number: Optional[str] = None
    monthly_rent: Optional[float] = None
    rate_per_unit: Optional[float] = None


class BillCreate(BaseModel):
    period_from: str  # ISO date "YYYY-MM-DD"
    period_to: str
    rent_amt: float
    late_fee: float = 0
    grace_period_days: int = 5


class ElectricityCreate(BaseModel):
    current_reading: float
    amount_paid: float = 0
    note: Optional[str] = None


# ---------- Helpers ----------
def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def make_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def normalize_phone(raw: str) -> str:
    """Normalize to '+<digits>'. Defaults to +91 (India) if no country code given."""
    if not raw:
        raise HTTPException(400, "Phone number required")
    s = re.sub(r"[^0-9+]", "", raw.strip())
    if s.startswith("+"):
        digits = re.sub(r"[^0-9]", "", s[1:])
        if len(digits) < 8:
            raise HTTPException(400, "Phone number too short")
        return "+" + digits
    digits = re.sub(r"[^0-9]", "", s)
    if len(digits) == 10:
        return "+91" + digits  # default India
    if len(digits) >= 11 and len(digits) <= 15:
        return "+" + digits
    raise HTTPException(400, "Invalid phone number")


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
        "phone": u["phone"],
        "name": u.get("name", ""),
        "role": u.get("role"),
        "linked_tenant_id": u.get("linked_tenant_id"),
        "linked_owner_id": u.get("linked_owner_id"),
        "upi_vpa": u.get("upi_vpa"),
    }


# ---------- Auth ----------
@api.post("/auth/send-otp")
async def send_otp(payload: OtpSendRequest):
    """DEV-MODE: generates a real 6-digit OTP, stores it with 5-min expiry, and returns it in the response.
    In production, swap out the `dev_otp` return value for an actual SMS send.
    """
    phone = normalize_phone(payload.phone)
    code = f"{random.randint(100000, 999999)}"
    await db.otp_codes.update_one(
        {"phone": phone},
        {
            "$set": {
                "phone": phone,
                "code": code,
                "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MINUTES),
                "created_at": now_utc(),
                "attempts": 0,
            }
        },
        upsert=True,
    )
    logger.info(f"[DEV-OTP] phone={phone} code={code} (shortcut={DEV_SHORTCUT_OTP})")
    return {
        "sent": True,
        "phone": phone,
        "dev_mode": True,
        "dev_otp": code,
        "dev_shortcut": DEV_SHORTCUT_OTP,
        "message": "DEV MODE — OTP returned in response. In production this would go via SMS.",
    }


@api.post("/auth/verify-otp")
async def verify_otp(payload: OtpVerifyRequest):
    phone = normalize_phone(payload.phone)
    code = (payload.code or "").strip()

    # Dev shortcut always works
    if code != DEV_SHORTCUT_OTP:
        rec = await db.otp_codes.find_one({"phone": phone}, {"_id": 0})
        if not rec:
            raise HTTPException(400, "No OTP requested for this number")
        exp = rec.get("expires_at")
        if exp and exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp and exp < now_utc():
            raise HTTPException(400, "OTP expired — please request a new one")
        if rec.get("attempts", 0) >= 5:
            raise HTTPException(429, "Too many attempts — request a new OTP")
        if rec["code"] != code:
            await db.otp_codes.update_one({"phone": phone}, {"$inc": {"attempts": 1}})
            raise HTTPException(400, "Incorrect OTP")
    # Consume the OTP record
    await db.otp_codes.delete_one({"phone": phone})

    # Upsert user by phone
    existing = await db.users.find_one({"phone": phone}, {"_id": 0})
    if existing:
        user_id = existing["user_id"]
        await db.users.update_one({"user_id": user_id}, {"$set": {"last_login": now_utc()}})
    else:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        # Auto-link: any unclaimed tenant slot with matching phone?
        slot = await db.tenants.find_one({"phone": phone, "linked_user_id": None}, {"_id": 0})
        role = None
        linked_tenant_id = None
        linked_owner_id = None
        if slot:
            role = "tenant"
            linked_tenant_id = slot["tenant_id"]
            linked_owner_id = slot["owner_id"]
            await db.tenants.update_one(
                {"tenant_id": slot["tenant_id"]},
                {"$set": {"linked_user_id": user_id, "status": "active"}},
            )
        await db.users.insert_one({
            "user_id": user_id,
            "phone": phone,
            "name": "",
            "role": role,
            "linked_tenant_id": linked_tenant_id,
            "linked_owner_id": linked_owner_id,
            "upi_vpa": None,
            "created_at": now_utc(),
            "last_login": now_utc(),
        })

    session_token = f"sess_{uuid.uuid4().hex}{uuid.uuid4().hex}"
    await db.user_sessions.insert_one({
        "session_token": session_token,
        "user_id": user_id,
        "expires_at": now_utc() + timedelta(days=30),
        "created_at": now_utc(),
    })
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
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role"):
        raise HTTPException(status_code=400, detail="Role already set")

    if payload.role == "owner":
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"role": "owner"}})
    else:
        slot = await db.tenants.find_one({"phone": user["phone"], "linked_user_id": None}, {"_id": 0})
        if not slot:
            raise HTTPException(
                status_code=404,
                detail="No tenant invitation found for your phone number. Ask your owner to add you first.",
            )
        await db.tenants.update_one(
            {"tenant_id": slot["tenant_id"]},
            {"$set": {"linked_user_id": user["user_id"], "status": "active"}},
        )
        await db.users.update_one(
            {"user_id": user["user_id"]},
            {"$set": {"role": "tenant", "linked_tenant_id": slot["tenant_id"], "linked_owner_id": slot["owner_id"]}},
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
async def _tenant_pending_amount(tenant_id: str) -> float:
    pending_bills = await db.bills.find(
        {"tenant_id": tenant_id, "payment_status": {"$in": ["pending", "marked_paid"]}},
        {"_id": 0},
    ).to_list(500)
    rent_pending = sum(b["total_amt"] for b in pending_bills)
    last_e = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort("created_at", -1).to_list(1)
    e_out = last_e[0]["outstanding"] if last_e else 0
    return round(rent_pending + e_out, 2)


@api.get("/tenants")
async def list_tenants(authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role") != "owner":
        raise HTTPException(status_code=403, detail="Owner only")
    tenants = await db.tenants.find({"owner_id": user["user_id"]}, {"_id": 0}).sort("created_at", 1).to_list(200)
    for t in tenants:
        t["pending_amount"] = await _tenant_pending_amount(t["tenant_id"])
    return {"tenants": tenants}


@api.post("/tenants")
async def create_tenant(payload: TenantCreate, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role") != "owner":
        raise HTTPException(status_code=403, detail="Owner only")
    phone = normalize_phone(payload.phone)
    tenant_id = make_id("tenant")
    existing_user = await db.users.find_one({"phone": phone}, {"_id": 0})
    linked_user_id = None
    status = "invited"
    if existing_user and not existing_user.get("role"):
        linked_user_id = existing_user["user_id"]
        status = "active"
        await db.users.update_one(
            {"user_id": existing_user["user_id"]},
            {"$set": {"role": "tenant", "linked_tenant_id": tenant_id, "linked_owner_id": user["user_id"]}},
        )
    doc = {
        "tenant_id": tenant_id,
        "owner_id": user["user_id"],
        "name": payload.name,
        "phone": phone,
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
    if user["user_id"] != t["owner_id"] and user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    t["pending_amount"] = await _tenant_pending_amount(tenant_id)
    return {"tenant": t}


@api.patch("/tenants/{tenant_id}")
async def update_tenant(tenant_id: str, payload: TenantUpdate, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    updates = {k: v for k, v in payload.dict(exclude_none=True).items()}
    if "phone" in updates:
        updates["phone"] = normalize_phone(updates["phone"])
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
    await db.bills.delete_many({"tenant_id": tenant_id})
    await db.electricity.delete_many({"tenant_id": tenant_id})
    await db.tenants.delete_one({"tenant_id": tenant_id})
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
    bills = await db.bills.find({"tenant_id": tenant_id}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return {"bills": bills}


@api.post("/tenants/{tenant_id}/bills")
async def create_bill(tenant_id: str, payload: BillCreate, authorization: Optional[str] = Header(None)):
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
    }
    await db.bills.insert_one(doc)
    doc.pop("_id", None)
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
    owner = await db.users.find_one({"user_id": b["owner_id"]}, {"_id": 0}) or {}
    return {"bill": b, "tenant": t, "owner_vpa": owner.get("upi_vpa"), "owner_name": owner.get("name")}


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
    user = await get_user_by_token(parse_bearer(authorization))
    b = await db.bills.find_one({"bill_id": bill_id}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Bill not found")
    t = await db.tenants.find_one({"tenant_id": b["tenant_id"]}, {"_id": 0})
    if user["user_id"] != (t or {}).get("linked_user_id"):
        raise HTTPException(403, "Tenant only")
    if b["payment_status"] != "pending":
        raise HTTPException(400, f"Cannot mark paid — status is {b['payment_status']}")
    await db.bills.update_one(
        {"bill_id": bill_id},
        {"$set": {"payment_status": "marked_paid", "marked_paid_at": now_utc()}},
    )
    await add_notification(
        b["owner_id"],
        f"{user.get('name') or t['name']} marked ₹{b['total_amt']} as paid — please confirm.",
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


# ---------- Electricity ----------
@api.get("/tenants/{tenant_id}/electricity")
async def list_electricity(tenant_id: str, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tenant not found")
    if user["user_id"] != t["owner_id"] and user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Forbidden")
    entries = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return {"entries": entries}


@api.post("/tenants/{tenant_id}/electricity")
async def create_electricity(tenant_id: str, payload: ElectricityCreate, authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t or t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Forbidden")
    last = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort("created_at", -1).to_list(1)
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
            f"Electricity: {units} units at ₹{t['rate_per_unit']}/u — bill ₹{bill_amt}, outstanding ₹{outstanding}.",
            "electricity_updated",
        )
    return {"entry": doc}


@api.post("/tenants/{tenant_id}/electricity/mark-paid")
async def tenant_mark_electricity_paid(tenant_id: str, authorization: Optional[str] = Header(None)):
    """Tenant marks their current electricity outstanding as paid via UPI.
    Creates a settlement entry (no new units consumed) with amount_paid = outstanding.
    Owner sees this immediately and can edit/delete it if the actual UPI transfer didn't land.
    """
    user = await get_user_by_token(parse_bearer(authorization))
    t = await db.tenants.find_one({"tenant_id": tenant_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tenant not found")
    if user["user_id"] != t.get("linked_user_id"):
        raise HTTPException(403, "Tenant only")
    last = await db.electricity.find({"tenant_id": tenant_id}, {"_id": 0}).sort("created_at", -1).to_list(1)
    if not last or last[0]["outstanding"] <= 0:
        raise HTTPException(400, "No electricity outstanding")
    prev_reading = last[0]["current_reading"]
    prev_outstanding = last[0]["outstanding"]
    entry = {
        "entry_id": make_id("elec"),
        "tenant_id": tenant_id,
        "owner_id": t["owner_id"],
        "previous_reading": prev_reading,
        "current_reading": prev_reading,
        "units_consumed": 0,
        "rate_per_unit": t["rate_per_unit"],
        "bill_amount": 0,
        "amount_paid": prev_outstanding,
        "outstanding": 0,
        "note": f"Marked paid by {user.get('name') or t['name']}",
        "created_at": now_utc(),
    }
    await db.electricity.insert_one(entry)
    entry.pop("_id", None)
    await add_notification(
        t["owner_id"],
        f"{user.get('name') or t['name']} marked ₹{prev_outstanding} electricity as paid — verify on your bank app.",
        "electricity_marked_paid",
    )
    return {"entry": entry}


# ---------- Notifications ----------
@api.get("/notifications")
async def list_notifications(authorization: Optional[str] = Header(None)):
    user = await get_user_by_token(parse_bearer(authorization))
    notifs = await db.notifications.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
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
    user = await get_user_by_token(parse_bearer(authorization))
    if user.get("role") != "owner":
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"role": "owner"}})
    if not user.get("upi_vpa"):
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"upi_vpa": "demo@upi"}})
    if not user.get("name"):
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"name": "Demo Owner"}})
    await db.tenants.delete_many({"owner_id": user["user_id"], "demo": True})

    demo_tenants = [
        {"name": "Rahul Sharma", "phone": "+919000000101", "room_number": "101", "monthly_rent": 9000, "rate_per_unit": 8},
        {"name": "Priya Iyer", "phone": "+919000000102", "room_number": "102", "monthly_rent": 8500, "rate_per_unit": 8},
        {"name": "Amit Verma", "phone": "+919000000103", "room_number": "201", "monthly_rent": 10500, "rate_per_unit": 8.5},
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
        await db.bills.insert_one({
            "bill_id": make_id("bill"),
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
        })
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
        })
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
    await db.users.create_index("phone", unique=True)
    await db.users.create_index("user_id", unique=True)
    await db.user_sessions.create_index("session_token", unique=True)
    await db.user_sessions.create_index("user_id")
    await db.user_sessions.create_index("expires_at", expireAfterSeconds=0)
    await db.tenants.create_index("owner_id")
    await db.tenants.create_index("tenant_id", unique=True)
    await db.tenants.create_index("phone")
    await db.bills.create_index("tenant_id")
    await db.bills.create_index("bill_id", unique=True)
    await db.electricity.create_index("tenant_id")
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.otp_codes.create_index("phone", unique=True)
    await db.otp_codes.create_index("expires_at", expireAfterSeconds=0)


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
