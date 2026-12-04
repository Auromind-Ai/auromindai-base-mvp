from decimal import Decimal
from typing import List, Optional
from pydantic import BaseModel, Field
from datetime import datetime


class WCCBalanceResponse(BaseModel):
    balance: Decimal
    currency: str = "INR"
    current_balance: Optional[Decimal] = None
    reference_full_amount: Optional[Decimal] = None
    fill_percentage: Optional[float] = None
    last_recharge_amount: Optional[Decimal] = None
    last_recharge_at: Optional[datetime] = None
    overage_balance: Optional[Decimal] = Decimal("0.00")   # Outstanding debt
    overage_enabled: Optional[bool] = False                  # Workspace overage policy
    status: Optional[str] = "Healthy"                        # Canonical status: Empty / Low / Healthy / Full
    wcc_locked: bool = False                                 # Entitlement lock state based on subscription
    spending_allowed: bool = True                            # WCC spending permission
    subscription_state: Optional[str] = "ACTIVE"             # ACTIVE / EXPIRED / FREE
    status_message: Optional[str] = None                     # Explanatory lock message for UI

    class Config:
        from_attributes = True


class WCCRateItem(BaseModel):
    category: str
    region: str
    rate_per_message: Decimal
    customer_price: Decimal
    is_active: bool

    class Config:
        from_attributes = True


class WCCEstimateRequest(BaseModel):
    audience_size: int = Field(..., gt=0, le=1000000, description="Audience size between 1 and 1,000,000")
    category: str = Field(..., min_length=1, max_length=50, pattern=r"^(?i)(marketing|utility|authentication|service)$")
    workspace_id: Optional[str] = None


class WCCEstimateResponse(BaseModel):
    estimated_cost: Decimal
    balance_sufficient: bool
    rate_applied: Decimal


class WCCRechargeInitiateRequest(BaseModel):
    amount: Decimal = Field(..., ge=Decimal("100.00"), le=Decimal("500000.00"), description="Recharge amount between ₹100 and ₹500,000")
    workspace_id: Optional[str] = None


class WCCRechargeInitiateResponse(BaseModel):
    gateway_order_id: str
    amount: int  # Amount in paise (e.g. 100000 for ₹1000)
    currency: str
    public_key: str
    recharge_log_id: str
    subtotal: Optional[Decimal] = None
    taxable_amount: Optional[Decimal] = None
    gst_rate: Optional[Decimal] = None
    gst_amount: Optional[Decimal] = None
    cgst: Optional[Decimal] = None
    sgst: Optional[Decimal] = None
    igst: Optional[Decimal] = None
    total_amount: Optional[Decimal] = None


class WCCRechargePreviewResponse(BaseModel):
    amount: Decimal
    subtotal: Decimal
    taxable_amount: Decimal
    gst_rate: Decimal
    gst_enabled: bool
    gst_tax_type: Optional[str] = "exclusive"
    tax_inclusive: Optional[bool] = False
    gst_amount: Decimal
    cgst: Decimal
    sgst: Decimal
    igst: Decimal
    total_amount: Decimal
    currency: str = "INR"
    customer_state: Optional[str] = None
    customer_country: Optional[str] = "IN"
    customer_gstin: Optional[str] = None
    place_of_supply: Optional[str] = None
    supplier_state: Optional[str] = None

    class Config:
        from_attributes = True



class WCCRechargeVerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
    workspace_id: Optional[str] = None



class WCCSessionItem(BaseModel):
    date: str
    session_id: str
    category: str
    status: str
    message_count: int
    debit_amount: Decimal
    rate_applied: Decimal

    class Config:
        from_attributes = True


class WCCSessionHistoryResponse(BaseModel):
    sessions: List[WCCSessionItem]
    total_count: int
    page: int
    limit: int
