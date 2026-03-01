import { useState, useEffect, useCallback, useMemo } from "react";

const API = "http://localhost:8000";

const GREEK_META = {
  delta:  { label: "DELTA",  desc: "Price sensitivity per $1 move",  color: "#00ff9d", range: [-1, 1] },
  gamma:  { label: "GAMMA",  desc: "Rate of delta change",            color: "#00cfff", range: [0, 0.2] },
  theta:  { label: "THETA",  desc: "Daily time decay (USD)",          color: "#ff6b6b", range: [-1, 0] },
  vega:   { label: "VEGA",   desc: "Sensitivity per 1% IV change",    color: "#ffd93d", range: [0, 1] },
  rho:    { label: "RHO",    desc: "Sensitivity per 1% rate change",  color: "#c77dff", range: [-1, 1] },
};

// ── Inline Black-Scholes (frontend, no backend calls needed for chart) ─────────
function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
function normCdf(x) { return 0.5 * (1 + erf(x / Math.sqrt(2))); }
function bsPrice(S, K, T, sigma, optionType) {
  if (T <= 0) return optionType === "call" ? Math.max(S - K, 0) : Math.max(K - S, 0);
  const r = 0.05;
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
  const d2 = d1 - sigma * Math.sqrt(T);
  if (optionType === "call") return S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
  return K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
}

// ── Date snapshot logic ────────────────────────────────────────────────────────
function getSnapshots(today, expDate, daysToExpiry) {
  const snapshots = [];
  const msDay = 86400000;
  if (daysToExpiry > 365) {
    let d = new Date(today);
    while (d < expDate) {
      snapshots.push(new Date(d));
      d = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
  } else if (daysToExpiry > 60) {
    let d = new Date(today);
    while (d < expDate) {
      snapshots.push(new Date(d));
      d = new Date(d.getTime() + 7 * msDay);
    }
  } else {
    let d = new Date(today);
    while (d < expDate) {
      snapshots.push(new Date(d));
      d = new Date(d.getTime() + msDay);
    }
  }
  snapshots.push(new Date(expDate));
  return snapshots;
}

function snapshotColor(t) {
  if (t < 0.5) {
    const r = Math.round(255 * (t * 2));
    return `rgb(${r}, 255, 100)`;
  }
  const g = Math.round(255 * (1 - (t - 0.5) * 2));
  return `rgb(255, ${g}, 60)`;
}

function formatSnapLabel(d, today) {
  const days = Math.round((d - today) / 86400000);
  if (days <= 0) return "Expiry";
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.round(days / 7)}w`;
  return `${Math.round(days / 30)}mo`;
}

// ── New PLChart — Date on X, Stock Price on Y, Green/Red fill ─────────────────
// Drop this into App.jsx replacing the old PLChart function

// ── New Heatmap PLChart — Grid based, optionsprofitcalculator style ─────────────
function PLChart({ result, entryPrice, optionType }) {
  const today = useMemo(() => new Date(), []);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });

  // Custom range bounds (defaults to +/- 15% of spot)
  const [customMin, setCustomMin] = useState("");
  const [customMax, setCustomMax] = useState("");

  // Sync defaults when the active option changes
  useEffect(() => {
    if (result) {
      setCustomMin((result.spot_price * 0.85).toFixed(0));
      setCustomMax((result.spot_price * 1.15).toFixed(0));
    }
  }, [result?.ticker, result?.strike, result?.spot_price]);

  const grid = useMemo(() => {
    if (!result) return null;

    const minPrice = parseFloat(customMin) || result.spot_price * 0.85;
    const maxPrice = parseFloat(customMax) || result.spot_price * 1.15;
    const expDate = new Date(result.expiration + "T00:00:00");
    const K = result.strike;
    const sigma = result.implied_vol;

    // Total $ invested (per share cost)
    const entryPerShare = parseFloat(entryPrice) || result.theoretical_price;

    const rows = 21; // 21 price rows
    const cols = 12; // 12 date columns

    // 1. Generate Price Array (Top to Bottom: Highest to Lowest)
    const prices = Array.from({ length: rows }, (_, i) =>
    maxPrice - (i * (maxPrice - minPrice)) / (rows - 1)
    );

    // 2. Generate Date Array (Left to Right: Today to Expiry)
    const now = today.getTime();
    const end = expDate.getTime();
    const dates = Array.from({ length: cols }, (_, i) => {
      if (i === cols - 1) return expDate;
      return new Date(now + (i * (end - now)) / (cols - 1));
    });

    // 3. Calculate Cells & Find Max/Min for color scaling
    let maxProfit = 0;
    let maxLoss = 0;

    const cells = prices.map((p) => {
      return dates.map((d, colIdx) => {
        const T = Math.max((d - today) / (365 * 86400000), 0);
        const theoPerShare = bsPrice(p, K, T, sigma, optionType);

        const pnlPerShare = theoPerShare - entryPerShare;
        const pnlTotal = pnlPerShare * 100; // Total $ P&L per contract
        const pnlPct = (pnlPerShare / entryPerShare) * 100;

        if (pnlTotal > maxProfit) maxProfit = pnlTotal;
        if (pnlTotal < maxLoss) maxLoss = pnlTotal;

        return {
          price: p,
          date: d,
          isExpiry: colIdx === cols - 1,
          theo: theoPerShare,
          pnlTotal,
          pnlPct
        };
      });
    });

    return { prices, dates, cells, maxProfit, maxLoss, spot: result.spot_price, entryPerShare };
  }, [result, customMin, customMax, entryPrice, optionType, today]);

  if (!grid) return null;

  // Cap the max profit color scale so massive call gains don't wash out realistic moves
  const colorScaleMax = Math.max(Math.abs(grid.maxLoss), grid.entryPerShare * 100 * 2);

  return (
    <div style={{
      background: "rgba(255,255,255,0.02)",
          border: "1px solid #ffffff0f",
          borderLeft: "3px solid #00ff9d",
          padding: "24px",
          position: "relative",
    }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 16 }}>
    <div>
    <div style={{ fontSize: 10, color: "#00ff9d", letterSpacing: 3, marginBottom: 4 }}>PROFIT / LOSS HEATMAP</div>
    <div style={{ fontSize: 11, color: "#555" }}>
    Total $ P&L per contract · Hover for exact metrics
    </div>
    </div>

    {/* Adjustable Bounds */}
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
    <label style={{ fontSize: 9, color: "#555", letterSpacing: 1 }}>MIN PRICE</label>
    <div style={{ display: "flex", alignItems: "center", background: "#ffffff08", border: "1px solid #ffffff15", padding: "4px 8px" }}>
    <span style={{ color: "#555", fontSize: 11 }}>$</span>
    <input
    type="number"
    value={customMin}
    onChange={(e) => setCustomMin(e.target.value)}
    style={{ background: "transparent", border: "none", color: "#e0e0e0", fontFamily: "'Space Mono', monospace", fontSize: 12, width: 50, outline: "none" }}
    />
    </div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
    <label style={{ fontSize: 9, color: "#555", letterSpacing: 1 }}>MAX PRICE</label>
    <div style={{ display: "flex", alignItems: "center", background: "#ffffff08", border: "1px solid #ffffff15", padding: "4px 8px" }}>
    <span style={{ color: "#555", fontSize: 11 }}>$</span>
    <input
    type="number"
    value={customMax}
    onChange={(e) => setCustomMax(e.target.value)}
    style={{ background: "transparent", border: "none", color: "#e0e0e0", fontFamily: "'Space Mono', monospace", fontSize: 12, width: 50, outline: "none" }}
    />
    </div>
    </div>
    </div>
    </div>

    <div style={{ overflowX: "auto", paddingBottom: "10px" }}>
    <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 11, fontFamily: "'Space Mono', monospace", textAlign: "right" }}>
    <thead>
    <tr>
    <th style={{ padding: "8px", color: "#888", borderBottom: "1px solid #ffffff15" }}>STOCK</th>
    {grid.dates.map((d, i) => (
      <th key={i} style={{
        padding: "8px 4px",
        color: i === grid.dates.length - 1 ? "#ff6b6b" : "#ccc",
        borderBottom: "1px solid #ffffff15",
        fontWeight: 600
      }}>
      {i === grid.dates.length - 1 ? "EXP" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
      </th>
    ))}
    <th style={{ padding: "8px", color: "#888", borderBottom: "1px solid #ffffff15" }}>+/-%</th>
    </tr>
    </thead>
    <tbody onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })} onMouseLeave={() => setHoveredCell(null)}>
    {grid.cells.map((row, rIdx) => {
      const price = grid.prices[rIdx];
      const pctMove = ((price - grid.spot) / grid.spot) * 100;
      const isNearSpot = Math.abs(price - grid.spot) / grid.spot < 0.015; // Highlight row near spot price

      return (
        <tr key={rIdx} style={{ background: isNearSpot ? "#ffffff08" : "transparent" }}>
        {/* Stock Price Column */}
        <td style={{
          padding: "6px 8px",
          color: isNearSpot ? "#00cfff" : "#eee",
          fontWeight: isNearSpot ? 700 : 400,
          borderRight: "1px solid #ffffff15",
          whiteSpace: "nowrap"
        }}>
        ${price.toFixed(2)}
        </td>

        {/* Heatmap Cells */}
        {row.map((cell, cIdx) => {
          const isProfit = cell.pnlTotal >= 0;

          // Scale intensity from 0.05 to 0.7 opacity
          const rawIntensity = isProfit
          ? Math.min(cell.pnlTotal / colorScaleMax, 1)
          : Math.min(Math.abs(cell.pnlTotal) / Math.abs(grid.maxLoss), 1);

          const opacity = (rawIntensity * 0.65) + 0.05;
          const bgColor = isProfit
          ? `rgba(0, 255, 157, ${opacity})`
          : `rgba(255, 107, 107, ${opacity})`;

          return (
            <td
            key={cIdx}
            onMouseEnter={() => setHoveredCell(cell)}
            style={{
              padding: "6px",
              background: bgColor,
              color: isProfit ? "#c0ffdf" : "#ffcaca",
              border: "1px solid #ffffff05",
              cursor: "crosshair",
              width: "60px",
              textAlign: "center"
            }}
            >
            {cell.pnlTotal > 0 ? "+" : ""}{cell.pnlTotal.toFixed(0)}
            </td>
          );
        })}

        {/* Percentage Move Column */}
        <td style={{
          padding: "6px 8px",
          color: pctMove > 0 ? "#00ff9d" : pctMove < 0 ? "#ff6b6b" : "#888",
          borderLeft: "1px solid #ffffff15",
          opacity: 0.8
        }}>
        {pctMove > 0 ? "+" : ""}{pctMove.toFixed(1)}%
        </td>
        </tr>
      );
    })}
    </tbody>
    </table>
    </div>

    {/* Floating Tooltip */}
    {hoveredCell && (
      <div style={{
        position: "fixed",
        left: mousePos.x + 15,
        top: mousePos.y + 15,
        background: "#0d1117",
        border: "1px solid #ffffff15",
        padding: "12px 16px",
        fontFamily: "'Space Mono', monospace",
        fontSize: 11,
        pointerEvents: "none",
        minWidth: 200,
        zIndex: 9999,
        boxShadow: "0 8px 32px rgba(0,0,0,0.8)"
      }}>
      <div style={{ color: "#888", marginBottom: 8, letterSpacing: 1, fontSize: 10, display: "flex", justifyContent: "space-between" }}>
      <span>{hoveredCell.isExpiry ? "EXPIRATION" : hoveredCell.date.toLocaleDateString("en-US", { weekday: 'short', month: 'short', day: 'numeric' })}</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
      <span style={{ color: "#555" }}>Stock Price</span>
      <span style={{ color: "#fff", fontWeight: 700 }}>${hoveredCell.price.toFixed(2)}</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
      <span style={{ color: "#555" }}>Option Value</span>
      <span style={{ color: "#00cfff" }}>${(hoveredCell.theo * 100).toFixed(0)}</span>
      </div>

      <div style={{ borderTop: "1px solid #ffffff15", paddingTop: 8, display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
      <span style={{ color: "#555" }}>Total P&L</span>
      <div style={{ textAlign: "right" }}>
      <div style={{ color: hoveredCell.pnlTotal >= 0 ? "#00ff9d" : "#ff6b6b", fontSize: 14, fontWeight: 700 }}>
      {hoveredCell.pnlTotal >= 0 ? "+" : ""}${hoveredCell.pnlTotal.toFixed(2)}
      </div>
      <div style={{ color: hoveredCell.pnlPct >= 0 ? "#00ff9d88" : "#ff6b6b88", fontSize: 10 }}>
      {hoveredCell.pnlPct >= 0 ? "+" : ""}{hoveredCell.pnlPct.toFixed(1)}%
      </div>
      </div>
      </div>
      </div>
    )}
    </div>
  );
}


// ── GreekCard ──────────────────────────────────────────────────────────────────
function GreekCard({ name, value, baseline }) {
  const meta = GREEK_META[name];
  const [min, max] = meta.range;
  const pct = Math.min(Math.max((value - min) / (max - min), 0), 1) * 100;
  const changed = baseline !== null && Math.abs(value - baseline) > 0.0001;
  const diff = baseline !== null ? value - baseline : 0;
  return (
    <div style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${meta.color}22`,
          borderLeft: `3px solid ${meta.color}`, padding: "18px 20px",
          display: "flex", flexDirection: "column", gap: 10, position: "relative", overflow: "hidden" }}>
          <div style={{ position: "absolute", top: 0, right: 0, width: 80, height: 80,
            background: `radial-gradient(circle, ${meta.color}15 0%, transparent 70%)`, pointerEvents: "none" }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
            <div style={{ fontSize: 11, color: meta.color, letterSpacing: 3, marginBottom: 4 }}>{meta.label}</div>
            <div style={{ fontSize: 11, color: "#666" }}>{meta.desc}</div>
            </div>
            {changed && (
              <div style={{ fontSize: 11, color: diff > 0 ? "#00ff9d" : "#ff6b6b",
                background: diff > 0 ? "#00ff9d15" : "#ff6b6b15", padding: "2px 8px", borderRadius: 2 }}>
                {diff > 0 ? "+" : ""}{diff.toFixed(4)}
                </div>
            )}
            </div>
            <div style={{ fontSize: 28, fontWeight: 700, color: "#f0f0f0", letterSpacing: -1 }}>{value.toFixed(4)}</div>
            <div style={{ height: 3, background: "#ffffff0f", borderRadius: 2, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pct}%`,
            background: `linear-gradient(90deg, ${meta.color}88, ${meta.color})`,
          borderRadius: 2, transition: "width 0.5s cubic-bezier(0.4,0,0.2,1)" }} />
          </div>
          </div>
  );
}

function StatChip({ label, value, accent }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid #ffffff12",
      padding: "10px 16px", display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ fontSize: 10, color: "#555", letterSpacing: 2 }}>{label}</div>
      <div style={{ fontSize: 16, color: accent || "#e0e0e0", fontWeight: 600 }}>{value}</div>
      </div>
  );
}

// ── Main App ───────────────────────────────────────────────────────────────────
export default function App() {
  const [ticker, setTicker]           = useState("AAPL");
  const [expirations, setExpirations] = useState([]);
  const [expiration, setExpiration]   = useState("");
  const [chain, setChain]             = useState([]);
  const [strike, setStrike]           = useState("");
  const [optionType, setOptionType]   = useState("call");
  const [volOverride, setVolOverride] = useState(null);
  const [result, setResult]           = useState(null);
  const [baseline, setBaseline]       = useState(null);
  const [loading, setLoading]         = useState(false);
  const [error, setError]             = useState("");
  const [tickerInput, setTickerInput] = useState("AAPL");
  const [entryPrice, setEntryPrice]   = useState("");
  const [marketPrice, setMarketPrice] = useState("");

  const loadExpirations = async (t) => {
    setExpirations([]); setExpiration(""); setChain([]); setStrike("");
    setResult(null); setBaseline(null); setEntryPrice(""); setMarketPrice("");
    try {
      const res  = await fetch(`${API}/expirations/${t}`);
      const data = await res.json();
      setExpirations(data.expirations || []);
      if (data.expirations?.length) {
        const first = data.expirations[0];
        setExpiration(first);
        const cr   = await fetch(`${API}/chain/${t}/${first}?option_type=call`);
        const cd   = await cr.json();
        setChain(cd);
        if (cd.length) setStrike(String(cd[Math.floor(cd.length / 2)].strike));
      }
    } catch { setError("Could not reach API. Is the backend running?"); }
  };

  useEffect(() => {
    if (!ticker || !expiration) return;
    (async () => {
      try {
        const res = await fetch(`${API}/chain/${ticker}/${expiration}?option_type=${optionType}`);
        const d   = await res.json();
        setChain(d);
        if (d.length) setStrike(String(d[Math.floor(d.length / 2)].strike));
      } catch {}
    })();
  }, [ticker, expiration, optionType]);

  const calculate = useCallback(async (overrideVol) => {
    if (!ticker || !strike || !expiration) return;
    setLoading(true); setError("");
    try {
      const res = await fetch(`${API}/calculate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, strike: parseFloat(strike), expiration, option_type: optionType, vol_override: overrideVol ?? null }),
      });
      if (!res.ok) throw new Error((await res.json()).detail);
      const data = await res.json();
      setResult(data);
      if (overrideVol === null) {
        setBaseline(data);
        setVolOverride(parseFloat((data.implied_vol * 100).toFixed(1)));
        const mp = data.theoretical_price.toFixed(2);
        setMarketPrice(mp);
        setEntryPrice(mp);
      }
    } catch (e) { setError(e.message); }
    setLoading(false);
  }, [ticker, strike, expiration, optionType]);

  useEffect(() => {
    if (!result || volOverride === null) return;
    const base = baseline ? parseFloat((baseline.implied_vol * 100).toFixed(1)) : null;
    if (base !== null && Math.abs(volOverride - base) < 0.05) { setResult(baseline); return; }
    const t = setTimeout(() => calculate(volOverride / 100), 200);
    return () => clearTimeout(t);
  }, [volOverride]);

  const ivDiff = result && baseline ? ((result.implied_vol - baseline.implied_vol) * 100).toFixed(1) : null;

  return (
    <div style={{ minHeight: "100vh", background: "#080a0f", color: "#e0e0e0",
      fontFamily: "'Space Mono', monospace",
      backgroundImage: "radial-gradient(ellipse 80% 50% at 50% -20%, #00ff9d08 0%, transparent 60%)" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=Syne:wght@700;800&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        input, select { outline: none; }
        input[type=range] { -webkit-appearance: none; width: 100%; height: 4px; background: #ffffff15; border-radius: 2px; cursor: pointer; }
        input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: #00ff9d; cursor: pointer; box-shadow: 0 0 10px #00ff9d88; }
        select option { background: #0d1117; }
        ::placeholder { color: #333; }
        `}</style>

        {/* Header */}
        <div style={{ borderBottom: "1px solid #ffffff0a", padding: "20px 40px",
          display: "flex", alignItems: "center", justifyContent: "space-between",
          background: "rgba(0,0,0,0.3)", backdropFilter: "blur(10px)", position: "sticky", top: 0, zIndex: 100 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          <span style={{ fontFamily: "'Syne', sans-serif", fontSize: 22, fontWeight: 800, color: "#00ff9d", letterSpacing: -1 }}>GREEKS</span>
          <span style={{ fontFamily: "'Syne', sans-serif", fontSize: 22, fontWeight: 800, color: "#ffffff30", letterSpacing: -1 }}>LIVE</span>
          <span style={{ fontSize: 10, color: "#444", letterSpacing: 3, marginLeft: 8 }}>OPTIONS ANALYTICS</span>
          </div>
          <div style={{ fontSize: 10, color: "#333", letterSpacing: 2 }}>BLACK-SCHOLES · YFINANCE</div>
          </div>

          <div style={{ maxWidth: 1100, margin: "0 auto", padding: "32px 40px", display: "flex", flexDirection: "column", gap: 28 }}>

          {/* Input Panel */}
          <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid #ffffff0f",
            padding: "24px 28px", display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr auto", gap: 16, alignItems: "end" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label style={{ fontSize: 10, color: "#555", letterSpacing: 3 }}>TICKER</label>
            <div style={{ display: "flex" }}>
            <input value={tickerInput} onChange={e => setTickerInput(e.target.value.toUpperCase())}
            onKeyDown={e => { if (e.key === "Enter") { setTicker(tickerInput); loadExpirations(tickerInput); } }}
            style={{ background: "#ffffff08", border: "1px solid #ffffff15", borderRight: "none",
              color: "#e0e0e0", padding: "10px 14px", fontFamily: "'Space Mono', monospace", fontSize: 14, width: "100%", letterSpacing: 2 }} />
              <button onClick={() => { setTicker(tickerInput); loadExpirations(tickerInput); }}
              style={{ background: "#00ff9d", border: "none", color: "#080a0f", padding: "10px 14px",
                cursor: "pointer", fontFamily: "'Space Mono', monospace", fontSize: 11, fontWeight: 700 }}>GO</button>
                </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 10, color: "#555", letterSpacing: 3 }}>EXPIRATION</label>
                <select value={expiration} onChange={e => setExpiration(e.target.value)}
                style={{ background: "#ffffff08", border: "1px solid #ffffff15", color: "#e0e0e0", padding: "10px 14px", fontFamily: "'Space Mono', monospace", fontSize: 13 }}>
                {expirations.map(e => <option key={e} value={e}>{e}</option>)}
                </select>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 10, color: "#555", letterSpacing: 3 }}>STRIKE</label>
                <select value={strike} onChange={e => setStrike(e.target.value)}
                style={{ background: "#ffffff08", border: "1px solid #ffffff15", color: "#e0e0e0", padding: "10px 14px", fontFamily: "'Space Mono', monospace", fontSize: 13 }}>
                {chain.map(c => <option key={c.strike} value={c.strike}>${c.strike}</option>)}
                </select>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 10, color: "#555", letterSpacing: 3 }}>TYPE</label>
                <div style={{ display: "flex" }}>
                {["call", "put"].map(t => (
                  <button key={t} onClick={() => setOptionType(t)} style={{
                    flex: 1, padding: "10px", border: "1px solid #ffffff15",
                    background: optionType === t ? (t === "call" ? "#00ff9d20" : "#ff6b6b20") : "#ffffff08",
                                           color: optionType === t ? (t === "call" ? "#00ff9d" : "#ff6b6b") : "#555",
                                           fontFamily: "'Space Mono', monospace", fontSize: 11, cursor: "pointer", letterSpacing: 2,
                                           borderRight: t === "call" ? "none" : "1px solid #ffffff15", transition: "all 0.2s" }}>
                                           {t.toUpperCase()}
                                           </button>
                ))}
                </div>
                </div>
                <button onClick={() => calculate(null)} disabled={loading || !strike} style={{
                  background: loading ? "#ffffff08" : "linear-gradient(135deg, #00ff9d, #00cfff)",
          border: "none", color: loading ? "#555" : "#080a0f", padding: "11px 28px",
          cursor: loading ? "not-allowed" : "pointer", fontFamily: "'Space Mono', monospace",
          fontSize: 11, fontWeight: 700, letterSpacing: 2, whiteSpace: "nowrap" }}>
          {loading ? "LOADING..." : "CALCULATE"}
          </button>
          </div>

          {error && (
            <div style={{ background: "#ff6b6b15", border: "1px solid #ff6b6b30", padding: "12px 16px", color: "#ff6b6b", fontSize: 12 }}>⚠ {error}</div>
          )}

          {result && (
            <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12 }}>
            <StatChip label="SPOT PRICE"  value={`$${result.spot_price}`}        accent="#e0e0e0" />
            <StatChip label="STRIKE"      value={`$${result.strike}`}            accent="#e0e0e0" />
            <StatChip label="THEO PRICE"  value={`$${result.theoretical_price}`} accent="#00ff9d" />
            <StatChip label="DAYS TO EXP" value={result.days_to_expiry}          accent="#ffd93d" />
            <StatChip label="IMPLIED VOL"
            value={`${(result.implied_vol * 100).toFixed(1)}%${ivDiff && ivDiff !== "0.0" ? ` (${ivDiff > 0 ? "+" : ""}${ivDiff}%)` : ""}`}
            accent={ivDiff && parseFloat(ivDiff) < 0 ? "#ff6b6b" : "#c77dff"} />
            </div>

            {/* Entry Price Boxes */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid #ffffff0f", padding: "16px 20px" }}>
            <div style={{ fontSize: 10, color: "#555", letterSpacing: 3, marginBottom: 8 }}>MARKET PRICE (AUTO)</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "#555" }}>$</span>
            <input value={marketPrice} readOnly style={{ background: "transparent", border: "none",
              color: "#666", fontFamily: "'Space Mono', monospace", fontSize: 20, fontWeight: 700, width: "100%", cursor: "default" }} />
              </div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid #00ff9d22",
                borderLeft: "3px solid #00ff9d", padding: "16px 20px" }}>
                <div style={{ fontSize: 10, color: "#00ff9d", letterSpacing: 3, marginBottom: 8 }}>YOUR ENTRY PRICE</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#555" }}>$</span>
                <input value={entryPrice} onChange={e => setEntryPrice(e.target.value)} placeholder={marketPrice}
                style={{ background: "transparent", border: "none", color: "#00ff9d",
                  fontFamily: "'Space Mono', monospace", fontSize: 20, fontWeight: 700, width: "100%" }} />
                  </div>
                  <div style={{ fontSize: 10, color: "#444", marginTop: 6 }}>Edit to reflect what you actually paid</div>
                  </div>
                  </div>

                  {/* P&L Chart */}
                  <PLChart result={result} entryPrice={entryPrice} optionType={optionType} />

                  {/* Vol Slider */}
                  <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid #c77dff22",
                    borderLeft: "3px solid #c77dff", padding: "20px 24px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                    <div>
                    <div style={{ fontSize: 10, color: "#c77dff", letterSpacing: 3, marginBottom: 4 }}>VOLATILITY OVERRIDE</div>
                    <div style={{ fontSize: 11, color: "#555" }}>Adjust IV — model IV crush or vol expansion</div>
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: "#c77dff" }}>{volOverride?.toFixed(1)}%</div>
                    </div>
                    <input type="range" min={1} max={200} step={0.5} value={volOverride ?? 25}
                    onChange={e => setVolOverride(parseFloat(e.target.value))} />
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#333", marginTop: 6 }}>
                    <span>1%</span>
                    <span style={{ color: "#555" }}>Base IV: {baseline ? `${(baseline.implied_vol * 100).toFixed(1)}%` : "—"}</span>
                    <span>200%</span>
                    </div>
                    </div>

                    {/* Greeks */}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12 }}>
                    {Object.keys(GREEK_META).map(name => (
                      <GreekCard key={name} name={name} value={result[name]} baseline={baseline ? baseline[name] : null} />
                    ))}
                    </div>

                    {result.vega > 0.05 && (
                      <div style={{ background: "#ffd93d08", border: "1px solid #ffd93d22",
                        borderLeft: "3px solid #ffd93d", padding: "14px 20px", fontSize: 12, color: "#aaa", lineHeight: 1.7 }}>
                        <span style={{ color: "#ffd93d", fontWeight: 700 }}>VEGA ALERT</span>{" "}
                        A 1% IV drop moves this position{" "}
                        <span style={{ color: "#ffd93d" }}>${Math.abs(result.vega).toFixed(2)} per contract</span>.
                        {" "}Stress-test with the vol slider above.
                        </div>
                    )}
                    </>
          )}

          {!result && !loading && (
            <div style={{ textAlign: "center", padding: "80px 40px", color: "#333", fontSize: 12, letterSpacing: 2 }}>
            ENTER A TICKER AND HIT CALCULATE TO BEGIN
            </div>
          )}
          </div>
          </div>
  );
}
