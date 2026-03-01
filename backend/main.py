from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import yfinance as yf
import numpy as np
from scipy.stats import norm
from datetime import datetime
import math

app = FastAPI(title="GreeksLive API")

# Allow React frontend to call this
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Lock this down in production
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Request / Response Models ────────────────────────────────────────────────

class GreeksRequest(BaseModel):
    ticker: str          # e.g. "AAPL"
    strike: float        # strike price
    expiration: str      # "YYYY-MM-DD"
    option_type: str     # "call" or "put"
    vol_override: float | None = None  # user-adjusted IV (0.0 - 2.0), optional

class GreeksResponse(BaseModel):
    ticker: str
    strike: float
    expiration: str
    option_type: str
    spot_price: float
    implied_vol: float   # the IV actually used in calc
    days_to_expiry: int
    theoretical_price: float
    delta: float
    gamma: float
    theta: float         # per day
    vega: float          # per 1% change in IV
    rho: float

# ─── Black-Scholes Engine ─────────────────────────────────────────────────────

def black_scholes(S, K, T, r, sigma, option_type):
    """
    S     = spot price
    K     = strike price
    T     = time to expiry in years
    r     = risk-free rate (use 0.05 as default ~ current T-bill)
    sigma = implied volatility (e.g. 0.25 = 25%)
    """
    if T <= 0:
        # Expired option — intrinsic value only
        if option_type == "call":
            return max(S - K, 0)
        else:
            return max(K - S, 0)

    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    if option_type == "call":
        price = S * norm.cdf(d1) - K * math.exp(-r * T) * norm.cdf(d2)
    else:
        price = K * math.exp(-r * T) * norm.cdf(-d2) - S * norm.cdf(-d1)

    return price

def calculate_greeks(S, K, T, r, sigma, option_type):
    """Returns all 5 greeks"""
    if T <= 0:
        return {"delta": 0, "gamma": 0, "theta": 0, "vega": 0, "rho": 0}

    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    # Standard normal PDF at d1
    nd1_pdf = norm.pdf(d1)

    # ── Delta ──────────────────────────────────────────────────────────────────
    if option_type == "call":
        delta = norm.cdf(d1)
    else:
        delta = norm.cdf(d1) - 1  # negative for puts

    # ── Gamma (same for calls and puts) ────────────────────────────────────────
    gamma = nd1_pdf / (S * sigma * math.sqrt(T))

    # ── Theta (per calendar day) ────────────────────────────────────────────────
    theta_common = -(S * nd1_pdf * sigma) / (2 * math.sqrt(T))
    if option_type == "call":
        theta = (theta_common - r * K * math.exp(-r * T) * norm.cdf(d2)) / 365
    else:
        theta = (theta_common + r * K * math.exp(-r * T) * norm.cdf(-d2)) / 365

    # ── Vega (per 1% move in IV) ────────────────────────────────────────────────
    vega = S * nd1_pdf * math.sqrt(T) / 100  # divide by 100 = per 1% not per 100%

    # ── Rho (per 1% move in risk-free rate) ────────────────────────────────────
    if option_type == "call":
        rho = K * T * math.exp(-r * T) * norm.cdf(d2) / 100
    else:
        rho = -K * T * math.exp(-r * T) * norm.cdf(-d2) / 100

    return {
        "delta": round(delta, 4),
        "gamma": round(gamma, 4),
        "theta": round(theta, 4),
        "vega":  round(vega, 4),
        "rho":   round(rho, 4),
    }

# ─── Helpers ──────────────────────────────────────────────────────────────────

def get_iv_from_chain(ticker: str, strike: float, expiration: str, option_type: str) -> tuple[float, float]:
    """
    Pulls options chain via yfinance.
    Returns (spot_price, implied_volatility).
    Falls back to 0.25 IV if not found (decent market average default).
    """
    stock = yf.Ticker(ticker)
    spot = stock.fast_info["lastPrice"]

    try:
        chain = stock.option_chain(expiration)
        df = chain.calls if option_type == "call" else chain.puts
        row = df[df["strike"] == strike]

        if row.empty:
            # Find nearest strike if exact not found
            nearest_idx = (df["strike"] - strike).abs().idxmin()
            row = df.loc[[nearest_idx]]

        iv = float(row["impliedVolatility"].values[0])
        if iv <= 0 or math.isnan(iv):
            iv = 0.25
    except Exception:
        iv = 0.25  # fallback

    return spot, iv

# ─── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/")
def root():
    return {"message": "GreeksLive API is running"}

@app.post("/calculate", response_model=GreeksResponse)
def calculate(req: GreeksRequest):
    try:
        # Fetch spot price and IV from yfinance
        spot, iv = get_iv_from_chain(
            req.ticker.upper(),
            req.strike,
            req.expiration,
            req.option_type.lower()
        )

        # If user passed a vol override, use that instead
        sigma = req.vol_override if req.vol_override else iv

        # Time to expiry in years
        exp_date = datetime.strptime(req.expiration, "%Y-%m-%d")
        days_to_expiry = (exp_date - datetime.today()).days
        T = max(days_to_expiry / 365, 0)

        r = 0.05  # ~current risk-free rate

        price = black_scholes(spot, req.strike, T, r, sigma, req.option_type.lower())
        greeks = calculate_greeks(spot, req.strike, T, r, sigma, req.option_type.lower())

        return GreeksResponse(
            ticker=req.ticker.upper(),
            strike=req.strike,
            expiration=req.expiration,
            option_type=req.option_type.lower(),
            spot_price=round(spot, 2),
            implied_vol=round(sigma, 4),
            days_to_expiry=days_to_expiry,
            theoretical_price=round(price, 4),
            **greeks
        )

    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/expirations/{ticker}")
def get_expirations(ticker: str):
    """Returns available expiration dates for a ticker — for the frontend dropdown"""
    try:
        stock = yf.Ticker(ticker.upper())
        return {"ticker": ticker.upper(), "expirations": list(stock.options)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/chain/{ticker}/{expiration}")
def get_chain(ticker: str, expiration: str, option_type: str = "call"):
    try:
        stock = yf.Ticker(ticker.upper())
        chain = stock.option_chain(expiration)
        df = chain.calls if option_type == "call" else chain.puts
        cols = ["strike", "lastPrice", "bid", "ask", "impliedVolatility", "volume", "openInterest"]
        # Replace NaN with 0 before serializing
        return df[cols].fillna(0).to_dict(orient="records")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
