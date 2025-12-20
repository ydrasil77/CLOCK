import React, { useEffect, useMemo, useRef, useState } from "react";
import { useWeather } from "./hooks/useWeather";
import { useAudio } from "./hooks/useAudio";
import { WeatherBackground } from "./components/WeatherBackground";

/**
 * Round Google Calendar Clock — 12‑hour Dial + Multi‑hand + Events
 * ----------------------------------------------------------------
 * Changes in this revision:
 *  - Switched face numerals to 1–12 and mapped time/event arcs to a 12‑hour dial
 *  - AM and PM events render on separate concentric rings to avoid overlap
 *  - Added a "Load mock day" button to preview with sample data (no login needed)
 *  - Keeps GSI login (popup‑robust), ICS fallback, hourly chime, tests
 */

const CLIENT_ID = "YOUR_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com"; // ← replace
const SCOPES = "https://www.googleapis.com/auth/calendar.readonly";
const GSI_SRC = "https://accounts.google.com/gsi/client";

// ----------------------------- Utilities -----------------------------
function useScript(src: string) {
    const [loaded, setLoaded] = useState(false);
    useEffect(() => {
        const existing = document.querySelector(`script[src="${src}"]`);
        if (existing) {
            if ((existing as HTMLScriptElement).dataset.loaded === "true") setLoaded(true);
            else existing.addEventListener("load", () => setLoaded(true));
            return;
        }
        const s = document.createElement("script");
        s.src = src; s.async = true; s.defer = true; s.dataset.loaded = "false";
        s.addEventListener("load", () => { s.dataset.loaded = "true"; setLoaded(true); });
        document.head.appendChild(s);
    }, [src]);
    return loaded;
}

function hashColor(key: string) {
    let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    const hue = h % 360; return `hsl(${hue} 75% 50%)`;
}
const minutesSinceMidnight = (d: Date) => d.getHours() * 60 + d.getMinutes();
const mod = (n: number, m: number) => ((n % m) + m) % m;
function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
    const toRad = (deg: number) => (deg - 90) * (Math.PI / 180);
    const s = toRad(startDeg); const e = toRad(endDeg);
    const x1 = cx + r * Math.cos(s); const y1 = cy + r * Math.sin(s);
    const x2 = cx + r * Math.cos(e); const y2 = cy + r * Math.sin(e);
    let d = endDeg - startDeg; if (d < 0) d += 360; // support wrap
    const large = d <= 180 ? 0 : 1;
    return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

// Build a filled "cake slice" (pie wedge) from center to the outer radius
function wedgePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
    const toRad = (deg: number) => (deg - 90) * (Math.PI / 180);
    const s = toRad(startDeg); const e = toRad(endDeg);
    const x1 = cx + r * Math.cos(s); const y1 = cy + r * Math.sin(s);
    const x2 = cx + r * Math.cos(e); const y2 = cy + r * Math.sin(e);
    let d = endDeg - startDeg; if (d < 0) d += 360;
    const large = d <= 180 ? 0 : 1;
    return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
}

// ----------------------------- Chime -----------------------------
function useHourlyChime(enabled: boolean, playSound: (file: File | null, fallback: () => void) => void, soundFile: File | null) {
    const lastHourRef = useRef<number | null>(null);
    useEffect(() => {
        if (!enabled) return; let raf: number;
        const tick = () => {
            const now = new Date(); const h = now.getHours();
            if (now.getMinutes() === 0 && now.getSeconds() === 0 && lastHourRef.current !== h) {
                lastHourRef.current = h;
                playSound(soundFile, () => playChimes(((h % 12) || 12)));
            }
            raf = requestAnimationFrame(tick);
        }; raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
    }, [enabled, playSound, soundFile]);
}
function playChimes(count: number) {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = ctx.currentTime;
    for (let i = 0; i < count; i++) {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        const o2 = ctx.createOscillator(); const g2 = ctx.createGain();
        o.type = "sine"; o.frequency.value = 560; o2.type = "sine"; o2.frequency.value = 840;
        const t0 = now + i * 1.1; const dur = 1.2;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.6, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        g2.gain.setValueAtTime(0.0001, t0); g2.gain.exponentialRampToValueAtTime(0.25, t0 + 0.01); g2.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.8);
        const filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.setValueAtTime(2200, t0);
        o.connect(g).connect(filt).connect(ctx.destination); o2.connect(g2).connect(filt);
        o.start(t0); o.stop(t0 + dur + 0.1); o2.start(t0); o2.stop(t0 + dur + 0.1);
    }
}

// ----------------------------- Auth (GSI) -----------------------------
function mapGSIError(err: unknown): string {
    const raw = typeof err === 'string' ? err : (err && (err as any).message) || String(err || '');
    if (/Failed to open popup window/i.test(raw)) {
        return "Sign‑in popup was blocked. Enable popups for this site or try a private window. You can also hold Ctrl/Cmd when clicking the button.";
    }
    return raw || "Sign‑in failed. Please try again.";
}

function useGoogleCalendarGSI() {
    const gsiLoaded = useScript(GSI_SRC);
    const [tokenClient, setTokenClient] = useState<any>(null);
    const [accessToken, setAccessToken] = useState<string | null>(null);
    const [calendarList, setCalendarList] = useState<any[]>([]);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [events, setEvents] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!gsiLoaded) return; try {
            // @ts-ignore
            const google = (window as any).google; if (!google?.accounts?.oauth2) return;
            const client = google.accounts.oauth2.initTokenClient({
                client_id: CLIENT_ID, scope: SCOPES, prompt: "consent",
                callback: (resp: any) => {
                    if (resp?.access_token) { setAccessToken(resp.access_token); setError(null); }
                    else if (resp?.error) setError(mapGSIError(resp.error));
                },
            }); setTokenClient(client);
        } catch (e: any) { setError("Failed to init Google Identity Services: " + (e?.message || "")); }
    }, [gsiLoaded]);

    const signIn = () => {
        setError(null); if (!tokenClient) { setError("Google services not ready yet. Try again in a moment."); return; }
        try { tokenClient.requestAccessToken({ prompt: "consent" }); } catch (e) { setError(mapGSIError(e)); }
        const start = Date.now(); const timeout = setTimeout(() => {
            if (!accessToken && document.hasFocus()) setError(mapGSIError("Failed to open popup window"));
        }, 2500);
        const stopWatch = setInterval(() => {
            if (accessToken || Date.now() - start > 10000) { clearTimeout(timeout); clearInterval(stopWatch); }
        }, 250);
    };

    const signOut = () => {
        if (accessToken) {
            try {
                // @ts-ignore
                const google = (window as any).google; if (google?.accounts?.oauth2?.revoke) google.accounts.oauth2.revoke(accessToken, () => { });
            } catch { }
        }
        setAccessToken(null); setCalendarList([]); setSelectedIds([]); setEvents([]); setError(null);
    };

    const authedFetch = async (url: string) => {
        if (!accessToken) throw new Error("Not authenticated");
        const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
        if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`); return res.json();
    };

    const loadCalendars = async () => {
        if (!accessToken) return; try {
            setLoading(true); setError(null);
            const data = await authedFetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250");
            const items = data.items || []; setCalendarList(items);
            if (items.length && selectedIds.length === 0) { const primary = items.find((c: any) => c.primary) || items[0]; setSelectedIds([primary.id]); }
        } catch (e: any) { setError("Failed to load calendars: " + (e?.message || "")); } finally { setLoading(false); }
    };

    const loadTodayEvents = async () => {
        if (!accessToken || !selectedIds.length) { setEvents([]); return; }
        try {
            setLoading(true); setError(null);
            const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(start); end.setDate(end.getDate() + 1);
            const all: any[] = [];
            for (const calId of selectedIds) {
                const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`);
                url.searchParams.set("timeMin", start.toISOString()); url.searchParams.set("timeMax", end.toISOString());
                url.searchParams.set("singleEvents", "true"); url.searchParams.set("orderBy", "startTime"); url.searchParams.set("maxResults", "250");
                const data = await authedFetch(url.toString()); const items = data.items || [];
                items.forEach((ev: any) => (ev.__calendarId = calId)); all.push(...items);
            }
            all.sort((a, b) => new Date(a.start.dateTime || a.start.date).getTime() - new Date(b.start.dateTime || b.start.date).getTime());
            setEvents(all);
        } catch (e: any) { setError("Failed to load events: " + (e?.message || "")); } finally { setLoading(false); }
    };

    useEffect(() => { if (accessToken) loadCalendars(); }, [accessToken]);
    useEffect(() => {
        if (!accessToken) return; loadTodayEvents(); const t = setInterval(loadTodayEvents, 60 * 1000); return () => clearInterval(t);
    }, [accessToken, selectedIds.join(",")]);

    return { accessToken, signIn, signOut, calendarList, selectedIds, setSelectedIds, events, loading, error, reload: loadTodayEvents } as const;
}

// ----------------------------- ICS fallback -----------------------------
async function parseICS(text: string) {
    // Basic DTSTART/DTEND/SUMMARY/LOCATION (no RRULE yet). Split lines safely across LF/CRLF.
    const lines = text.split(/\r?\n/);
    const events: any[] = []; let cur: any = null;
    for (const raw of lines) {
        const line = raw.trim();
        if (line === "BEGIN:VEVENT") cur = {};
        else if (line === "END:VEVENT" && cur) { events.push(cur); cur = null; }
        else if (cur) {
            if (line.startsWith("DTSTART")) cur.start = parseICSDate(line.split(":")[1]);
            if (line.startsWith("DTEND")) cur.end = parseICSDate(line.split(":")[1]);
            if (line.startsWith("SUMMARY:")) cur.summary = line.slice(8);
            if (line.startsWith("LOCATION:")) cur.location = line.slice(9);
        }
    }
    return events;
}
function parseICSDate(v: string) {
    if (!v) return new Date(NaN);
    if (/^\d{8}T\d{6}Z$/.test(v)) return new Date(v); // Zulu
    if (/^\d{8}$/.test(v)) { // all‑day
        const y = Number(v.slice(0, 4)); const m = Number(v.slice(4, 6)) - 1; const d = Number(v.slice(6, 8));
        return new Date(y, m, d, 0, 0, 0, 0);
    }
    const y = Number(v.slice(0, 4)); const m = Number(v.slice(4, 6)) - 1; const d = Number(v.slice(6, 8));
    const hh = Number(v.slice(9, 11) || "0"); const mm = Number(v.slice(11, 13) || "0"); const ss = Number(v.slice(13, 15) || "0");
    return new Date(y, m, d, hh, mm, ss); // naive local
}

// Map calendar events onto 12‑hour dial with AM/PM rings
function useSegments12h(events: any[]) {
    return useMemo(() => events.map((ev) => {
        const startStr = ev.start?.dateTime || ev.start?.date || ev.start; const endStr = ev.end?.dateTime || ev.end?.date || ev.end;
        const start = new Date(startStr); const end = new Date(endStr); const now = new Date();
        const startMin = minutesSinceMidnight(start); const endMinAbs = minutesSinceMidnight(end);
        // force minimum duration 1 minute visual
        const endMin = Math.max(startMin + 1, endMinAbs);
        const am = start.getHours() < 12;
        const start12 = mod(startMin, 720); const end12 = mod(endMin, 720);
        const startDeg = (start12 / 720) * 360; const endDeg = (end12 / 720) * 360; const midDeg = (startDeg + (startDeg <= endDeg ? endDeg : endDeg + 360)) / 2 % 360;
        const done = end < now; const calId = ev.__calendarId || ev.__source || "unknown"; const color = hashColor(calId + (ev.summary || ""));
        const ring: 'AM' | 'PM' = am ? 'AM' : 'PM';
        return { id: (ev.id || ev.uid || ev.summary || Math.random().toString(36)).toString(), title: ev.summary || "(no title)", location: ev.location || "", start, end, startDeg, endDeg, midDeg, done, color, calendarId: calId, ring };
    }), [events]);
}

// ----------------------------- Main Component -----------------------------
export default function RoundGoogleCalendarClock() {
    // Auth + data
    const { accessToken, signIn, signOut, calendarList, selectedIds, setSelectedIds, events, loading, error, reload } = useGoogleCalendarGSI();

    const rootRef = useRef<HTMLDivElement | null>(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [pseudoFullscreen, setPseudoFullscreen] = useState(false);

    useEffect(() => {
        const handler = () => {
            setIsFullscreen(!!document.fullscreenElement);
        };
        document.addEventListener("fullscreenchange", handler);
        return () => document.removeEventListener("fullscreenchange", handler);
    }, []);

    const toggleFullscreen = () => {
        const el = rootRef.current;
        if (!el) return;
        // Try real fullscreen first
        const anyEl: any = el as any;
        if (!document.fullscreenElement && anyEl.requestFullscreen) {
            anyEl.requestFullscreen().catch(() => {
                // Fallback: pseudo fullscreen
                setPseudoFullscreen(v => !v);
            });
        } else if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {
                setPseudoFullscreen(false);
            });
        } else {
            // Environment does not support fullscreen API
            setPseudoFullscreen(v => !v);
        }
    };

    // Optional ICS + mock
    const [icsUrl, setIcsUrl] = useState(""); const [icsEvents, setIcsEvents] = useState<any[]>([]);
    const handleAddICS = async () => { if (!icsUrl) return; try { const res = await fetch(icsUrl); const txt = await res.text(); const evs = await parseICS(txt); evs.forEach((e) => (e.__source = icsUrl)); setIcsEvents((arr) => [...arr, ...evs]); setIcsUrl(""); } catch (e) { console.error(e); } };
    const loadMockDay = () => {
        const today = new Date(); const make = (h: number, m: number) => { const d = new Date(today); d.setHours(h, m, 0, 0); return d; };
        const src = 'mock';
        const evs = [
            { summary: 'Breakfast', location: 'Kitchen', start: { dateTime: make(7, 45) }, end: { dateTime: make(8, 15) } },
            { summary: 'Stand‑up', location: 'Room A', start: { dateTime: make(9, 0) }, end: { dateTime: make(9, 15) } },
            { summary: 'Client Call', location: 'Meet', start: { dateTime: make(10, 30) }, end: { dateTime: make(11, 15) } },
            { summary: 'Lunch', location: 'Café', start: { dateTime: make(12, 0) }, end: { dateTime: make(12, 45) } },
            { summary: 'Focus block', location: 'Desk', start: { dateTime: make(13, 0) }, end: { dateTime: make(15, 0) } },
            { summary: 'School pickup', location: 'Skole', start: { dateTime: make(15, 30) }, end: { dateTime: make(16, 0) } },
            { summary: 'Gym', location: 'Fitness', start: { dateTime: make(17, 30) }, end: { dateTime: make(18, 30) } },
            { summary: 'Dinner', location: 'Home', start: { dateTime: make(19, 0) }, end: { dateTime: make(20, 0) } },
            { summary: 'Movie', location: 'Cinema', start: { dateTime: make(21, 0) }, end: { dateTime: make(23, 0) } },
        ];
        evs.forEach((e: any) => e.__source = src);
        setIcsEvents(evs);
    };

    // Audio
    const { playSound } = useAudio();
    const [hourlySound, setHourlySound] = useState<File | null>(null);
    const [appointmentSound, setAppointmentSound] = useState<File | null>(null);

    // Time + chime
    const [now, setNow] = useState(new Date()); useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
    const [chimeEnabled, setChimeEnabled] = useState(true);
    useHourlyChime(chimeEnabled, playSound, hourlySound);

    // Segments mapped to 12h rings
    const mergedEvents = [...events, ...icsEvents]; const segments = useSegments12h(mergedEvents);

    // Appointment Alerts
    const alertedEvents = useRef<Set<string>>(new Set());
    useEffect(() => {
        const checkAlerts = () => {
            const nowTime = new Date().getTime();
            // Check events starting within the last minute (to avoid missing if tick is slightly off)
            // and haven't been alerted yet.
            const upcoming = segments.filter(s => {
                const diff = s.start.getTime() - nowTime;
                return diff <= 0 && diff > -60000 && !alertedEvents.current.has(s.id);
            });

            upcoming.forEach(s => {
                alertedEvents.current.add(s.id);
                playSound(appointmentSound, () => {
                    // Default beep for appointment? Or just silence if no custom sound?
                    // Let's do a simple double beep
                    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
                    const t = ctx.currentTime;
                    const o = ctx.createOscillator(); o.frequency.value = 880;
                    const g = ctx.createGain(); g.gain.value = 0.1;
                    o.connect(g).connect(ctx.destination);
                    o.start(t); o.stop(t + 0.1);
                    const o2 = ctx.createOscillator(); o2.frequency.value = 880;
                    const g2 = ctx.createGain(); g2.gain.value = 0.1;
                    o2.connect(g2).connect(ctx.destination);
                    o2.start(t + 0.2); o2.stop(t + 0.3);
                });
            });
        };
        const t = setInterval(checkAlerts, 1000);
        return () => clearInterval(t);
    }, [segments, playSound, appointmentSound]);

    // Geometry
    const size = 520; const cx = size / 2; const cy = size / 2; const radius = size * 0.42; const labelR_AM = radius - 22; const labelR_PM = radius - 44;

    // Hands angles (already 12h‑based)
    const h = now.getHours(); const m = now.getMinutes(); const s = now.getSeconds();
    const secondAngle = (s / 60) * 360; const minuteAngle = (m / 60) * 360 + (s / 60) * 6; const hourAngle = ((h % 12) / 12) * 360 + (m / 60) * 30;

    // Weather
    const realWeather = useWeather();
    const [mockWeather, setMockWeather] = useState<any>(null);
    const weather = mockWeather || realWeather;

    const showUI = !isFullscreen && !pseudoFullscreen;

    return (
        <>
            <WeatherBackground weatherCode={weather.weatherCode} isDay={weather.isDay} />
            <div ref={rootRef} className={`w-full min-h-screen text-neutral-100 flex flex-col items-center p-4 ${pseudoFullscreen ? "fixed inset-0 z-50" : ""} transition-colors duration-500`}>
                <div className="w-full max-w-5xl">
                    {showUI && (
                        <header className="flex items-center justify-between gap-4 mb-4">
                            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Round Google Calendar Clock (12‑hour)</h1>
                            <div className="flex items-center gap-2">
                                <label className="flex items-center gap-2 text-sm opacity-90"><input type="checkbox" className="h-4 w-4" checked={chimeEnabled} onChange={(e) => setChimeEnabled(e.target.checked)} /> Hourly chime</label>
                                <button
                                    onClick={toggleFullscreen}
                                    className="px-3 py-2 rounded-xl bg-neutral-700 hover:bg-neutral-600 text-xs sm:text-sm"
                                >
                                    Fullscreen
                                </button>
                                {!accessToken ? (
                                    <button onClick={signIn} className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white shadow">Sign in to Google</button>
                                ) : (
                                    <button onClick={signOut} className="px-3 py-2 rounded-xl bg-neutral-700 hover:bg-neutral-600 text-white">Sign out</button>
                                )}
                            </div>
                        </header>
                    )}

                    {/* Weather Debug Panel */}
                    {showUI && (
                        <div className="mb-4 rounded-2xl bg-neutral-800/60 border border-neutral-700 p-3 flex flex-wrap gap-2 justify-center">
                            <div className="text-xs font-mono w-full text-center opacity-70 mb-1">Weather Debug ({weather.loading ? 'Loading...' : `${weather.temperature}°C`})</div>
                            <button onClick={() => setMockWeather(null)} className="px-2 py-1 bg-neutral-700 rounded text-xs">Real</button>
                            <button onClick={() => setMockWeather({ weatherCode: 0, isDay: true, temperature: 20 })} className="px-2 py-1 bg-sky-600 rounded text-xs">Day Clear</button>
                            <button onClick={() => setMockWeather({ weatherCode: 0, isDay: false, temperature: 10 })} className="px-2 py-1 bg-slate-700 rounded text-xs">Night Clear</button>
                            <button onClick={() => setMockWeather({ weatherCode: 61, isDay: true, temperature: 15 })} className="px-2 py-1 bg-blue-600 rounded text-xs">Rain</button>
                            <button onClick={() => setMockWeather({ weatherCode: 71, isDay: true, temperature: -2 })} className="px-2 py-1 bg-white/20 rounded text-xs">Snow</button>
                            <button onClick={() => setMockWeather({ weatherCode: 95, isDay: false, temperature: 18 })} className="px-2 py-1 bg-purple-900 rounded text-xs">Storm</button>
                        </div>
                    )}

                    {error && showUI && (
                        <div className="mb-3 rounded-xl bg-red-600/15 border border-red-600/40 p-3 text-sm text-red-200">{error}</div>
                    )}

                    <div className={`mb-4 grid ${showUI ? "md:grid-cols-3" : "grid-cols-1 justify-center"} gap-4 items-start`}>
                        {showUI && (
                            <div className="md:col-span-1 space-y-4">
                                <div className="rounded-2xl bg-neutral-800/60 border border-neutral-700 p-3">
                                    <div className="text-sm font-medium mb-2">Google Calendars</div>
                                    {!accessToken && <p className="text-xs opacity-70 mb-2">Sign in above to load your calendars. If the popup is blocked, allow popups for this site or try an incognito window.</p>}
                                    {accessToken && (
                                        <>
                                            <div className="max-h-64 overflow-auto pr-2 space-y-1">
                                                {calendarList.map((cal) => (
                                                    <label key={cal.id} className="flex items-center gap-2 text-sm">
                                                        <input type="checkbox" checked={selectedIds.includes(cal.id)} onChange={(e) => { if (e.target.checked) setSelectedIds([...new Set([...selectedIds, cal.id])]); else setSelectedIds(selectedIds.filter((id) => id !== cal.id)); }} />
                                                        <span className="inline-flex items-center gap-2"><span className="inline-block w-3 h-3 rounded" style={{ background: hashColor(cal.id) }} />{cal.summary}</span>
                                                    </label>
                                                ))}
                                            </div>
                                            <div className="mt-3 flex gap-2">
                                                <button onClick={reload} className="px-3 py-1.5 rounded-lg bg-neutral-700 hover:bg-neutral-600 text-xs">Refresh</button>
                                                {loading && <span className="text-xs opacity-70">Loading…</span>}
                                            </div>
                                        </>
                                    )}
                                </div>

                                <div className="rounded-2xl bg-neutral-800/60 border border-neutral-700 p-3">
                                    <div className="text-sm font-medium mb-2">Add public ICS (optional)</div>
                                    <div className="flex gap-2">
                                        <input value={icsUrl} onChange={(e) => setIcsUrl(e.target.value)} placeholder="https://…/calendar.ics" className="flex-1 px-2 py-1.5 rounded-lg bg-neutral-900 border border-neutral-700 text-sm" />
                                        <button onClick={handleAddICS} className="px-3 py-1.5 rounded-lg bg-neutral-700 hover:bg-neutral-600 text-xs">Add</button>
                                        <button onClick={loadMockDay} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs text-white">Load mock day</button>
                                    </div>
                                    <p className="mt-2 text-[11px] opacity-60">Great for public holiday calendars, or click "Load mock day" to preview without data.</p>
                                </div>

                                <div className="rounded-2xl bg-neutral-800/60 border border-neutral-700 p-3">
                                    <div className="text-sm font-medium mb-2">Audio Settings</div>
                                    <div className="space-y-3">
                                        <div>
                                            <label className="block text-xs opacity-70 mb-1">Hourly Chime Sound</label>
                                            <input type="file" accept="audio/*" onChange={(e) => setHourlySound(e.target.files?.[0] || null)} className="text-xs w-full text-neutral-400 file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:bg-neutral-700 file:text-neutral-200 hover:file:bg-neutral-600" />
                                            {hourlySound && <div className="text-[10px] text-emerald-400 mt-0.5">Selected: {hourlySound.name}</div>}
                                        </div>
                                        <div>
                                            <label className="block text-xs opacity-70 mb-1">Appointment Alert Sound</label>
                                            <input type="file" accept="audio/*" onChange={(e) => setAppointmentSound(e.target.files?.[0] || null)} className="text-xs w-full text-neutral-400 file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:bg-neutral-700 file:text-neutral-200 hover:file:bg-neutral-600" />
                                            {appointmentSound && <div className="text-[10px] text-emerald-400 mt-0.5">Selected: {appointmentSound.name}</div>}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className={showUI ? "md:col-span-2" : "col-span-1 flex justify-center"}>
                            <div className={`relative rounded-[28px] p-6 ${showUI ? "bg-neutral-800/40 border border-neutral-700/70" : ""}`}>
                                {showUI && (
                                    <div className="flex items-center justify-between mb-3">
                                        <div className="text-sm opacity-80">Today · {now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })}</div>
                                        {loading && <div className="text-xs opacity-70">Loading…</div>}
                                    </div>
                                )}
                                {!showUI && (
                                    <button
                                        onClick={toggleFullscreen}
                                        className="absolute top-4 right-4 z-50 p-2 rounded-full bg-black/20 hover:bg-black/40 text-white/50 hover:text-white transition-colors"
                                        title="Exit Fullscreen"
                                    >
                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                                        </svg>
                                    </button>
                                )}

                                {/* CLOCK SVG */}
                                <div className="relative mx-auto" style={{ width: size, height: size }}>
                                    <div className="absolute inset-0 rounded-full shadow-[inset_0_0_40px_rgba(0,0,0,0.6),0_30px_60px_rgba(0,0,0,0.35)]" />
                                    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
                                        <defs>
                                            <clipPath id="clockFaceClip">
                                                <circle cx={cx} cy={cy} r={radius} />
                                            </clipPath>
                                            <radialGradient id="faceGrad" cx="50%" cy="50%" r="65%">
                                                <stop offset="0%" stopColor="#f5f1e6" />
                                                <stop offset="70%" stopColor="#efe8d7" />
                                                <stop offset="100%" stopColor="#e3dac5" />
                                            </radialGradient>
                                        </defs>

                                        {/* Outer Rings */}
                                        <circle cx={cx} cy={cy} r={radius + 28} fill="#222" />
                                        <circle cx={cx} cy={cy} r={radius + 18} fill="#2d2d2d" />
                                        <circle cx={cx} cy={cy} r={radius + 12} fill="#111" />

                                        {/* Weather Background in Clock Face */}
                                        <foreignObject x={cx - radius} y={cy - radius} width={radius * 2} height={radius * 2} clipPath="url(#clockFaceClip)">
                                            <div className="w-full h-full relative">
                                                <WeatherBackground weatherCode={weather.weatherCode} isDay={weather.isDay} className="absolute inset-0 w-full h-full" />
                                                {/* Semi-transparent overlay for legibility */}
                                                <div className={`absolute inset-0 ${weather.isDay ? 'bg-white/30' : 'bg-black/30'}`} />
                                            </div>
                                        </foreignObject>

                                        {/* Clock Face Border (fill is now transparent to show weather) */}
                                        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#333" strokeWidth={1} />

                                        {/* Temperature Display */}
                                        <text x={cx} y={cy + radius * 0.6} textAnchor="middle" fontSize={24} fontWeight="bold" fill={weather.isDay ? "#222" : "#fff"} style={{ textShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
                                            {weather.loading ? "--" : `${Math.round(weather.temperature)}°`}
                                        </text>

                                        {/* Ticks */}
                                        {[...Array(60)].map((_, i) => {
                                            const angle = (i / 60) * 360; const isHour = i % 5 === 0; const len = isHour ? 16 : 6;
                                            const rw1 = radius - 6; const rw2 = radius - 6 - len; const a = (angle - 90) * (Math.PI / 180);
                                            const x1 = cx + rw1 * Math.cos(a); const y1 = cy + rw1 * Math.sin(a);
                                            const x2 = cx + rw2 * Math.cos(a); const y2 = cy + rw2 * Math.sin(a);
                                            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={weather.isDay ? "#1f1f1f" : "#e5e5e5"} strokeWidth={isHour ? 2 : 1} />;
                                        })}

                                        {/* 12h numerals (base layer) */}
                                        {[...Array(12)].map((_, idx) => {
                                            const num = (idx + 1); // 1..12
                                            const angle = (num / 12) * 360;
                                            const a = (angle - 90) * (Math.PI / 180);
                                            const rNum = radius - 38;
                                            const x = cx + rNum * Math.cos(a);
                                            const y = cy + rNum * Math.sin(a) + 4;
                                            return (
                                                <text
                                                    key={"base-" + num}
                                                    x={x}
                                                    y={y}
                                                    textAnchor="middle"
                                                    fontSize={14}
                                                    fill={weather.isDay ? "#2c2c2c" : "#ddd"}
                                                    fontWeight={700}
                                                >
                                                    {num}
                                                </text>
                                            );
                                        })}

                                        {/* Event slices as filled cake wedges */}
                                        {segments.map((s) => {
                                            // Angle span for this event
                                            let spanDeg = s.endDeg - s.startDeg;
                                            if (spanDeg <= 0) spanDeg += 360;

                                            // Outer radius for the slice (keep a little margin inside the ticks)
                                            const sliceR = radius - 10;

                                            // Skip slices that are too tiny to see
                                            if (spanDeg < 4) return null;

                                            const path = wedgePath(cx, cy, sliceR, s.startDeg, s.endDeg);
                                            const fillColor = s.done ? "#444444" : s.color; // Darker grey for done
                                            const baseOpacity = s.done ? 0.3 : 0.95; // Lower opacity for done

                                            // Text position: middle of the slice at ~60% radius
                                            const midDeg = (s.startDeg + (s.startDeg <= s.endDeg ? s.endDeg : s.endDeg + 360)) / 2 % 360;
                                            const textR = sliceR * 0.6;
                                            const a = (midDeg - 90) * (Math.PI / 180);
                                            const x = cx + textR * Math.cos(a);
                                            const y = cy + textR * Math.sin(a);

                                            // Decide how much text fits along the arc at textR
                                            const arcLength = 2 * Math.PI * textR * (spanDeg / 360);
                                            const approxCharWidth = 6; // px per character at font-size 10
                                            const maxChars = Math.max(4, Math.floor(arcLength / approxCharWidth));

                                            const fullTxt = s.title + (s.location ? ` · ${s.location}` : "");
                                            let txt = fullTxt;
                                            if (fullTxt.length > maxChars) {
                                                txt = fullTxt.slice(0, Math.max(1, maxChars - 1)) + "…";
                                            }

                                            // If even the truncated text wouldn't be readable, skip label
                                            if (!txt || maxChars < 4) {
                                                return (
                                                    <path
                                                        key={s.id}
                                                        d={path}
                                                        fill={fillColor}
                                                        fillOpacity={baseOpacity}
                                                    />
                                                );
                                            }

                                            const rot = midDeg - 90;

                                            return (
                                                <g key={s.id}>
                                                    <path d={path} fill={fillColor} fillOpacity={baseOpacity} />
                                                    <g transform={`translate(${x},${y}) rotate(${rot})`}>
                                                        <text
                                                            x={0}
                                                            y={0}
                                                            textAnchor="middle"
                                                            dominantBaseline="middle"
                                                            fontSize={10}
                                                            fontWeight={600}
                                                            fill={s.done ? "#888888" : "#000000"}
                                                            opacity={baseOpacity}
                                                        >
                                                            {txt}
                                                        </text>
                                                    </g>
                                                </g>
                                            );
                                        })}

                                        {/* 12h numerals on top of slices */}
                                        {[...Array(12)].map((_, idx) => {
                                            const num = (idx + 1); // 1..12
                                            const angle = (num / 12) * 360;
                                            const a = (angle - 90) * (Math.PI / 180);
                                            const rNum = radius - 38;
                                            const x = cx + rNum * Math.cos(a);
                                            const y = cy + rNum * Math.sin(a) + 4;
                                            return (
                                                <text
                                                    key={"top-" + num}
                                                    x={x}
                                                    y={y}
                                                    textAnchor="middle"
                                                    fontSize={14}
                                                    fill="#111111"
                                                    fontWeight={700}
                                                >
                                                    {num}
                                                </text>
                                            );
                                        })}

                                        {/* Hands (draw on top) */}
                                        {(() => {
                                            const a = (hourAngle - 90) * Math.PI / 180; const x = cx + (radius - 120) * Math.cos(a); const y = cy + (radius - 120) * Math.sin(a);
                                            return <line x1={cx} y1={cy} x2={x} y2={y} stroke="#111" strokeWidth={6} strokeLinecap="round" />;
                                        })()}
                                        {(() => {
                                            const a = (minuteAngle - 90) * Math.PI / 180; const x = cx + (radius - 60) * Math.cos(a); const y = cy + (radius - 60) * Math.sin(a);
                                            return <line x1={cx} y1={cy} x2={x} y2={y} stroke="#222" strokeWidth={4} strokeLinecap="round" />;
                                        })()}
                                        {(() => {
                                            const a = (secondAngle - 90) * Math.PI / 180; const x = cx + (radius - 40) * Math.cos(a); const y = cy + (radius - 40) * Math.sin(a);
                                            return <line x1={cx} y1={cy} x2={x} y2={y} stroke="#b21e2b" strokeWidth={2} strokeLinecap="round" />;
                                        })()}
                                        <circle cx={cx} cy={cy} r={6} fill="#000" />
                                    </svg>
                                </div>

                                {/* Legend */}
                                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                                    <div className="col-span-2 sm:col-span-3 flex items-center gap-3 pb-1">
                                        <span className="inline-flex items-center gap-1 text-[11px] opacity-80"><span className="inline-block w-3 h-3 rounded bg-white/40 border border-white/60" style={{ width: 12, height: 12, borderRadius: 9999 }} /> AM outer ring</span>
                                        <span className="inline-flex items-center gap-1 text-[11px] opacity-80"><span className="inline-block w-3 h-3 rounded bg-white/20 border border-white/40" style={{ width: 12, height: 12, borderRadius: 9999 }} /> PM inner ring</span>
                                    </div>
                                    {segments.slice(0, 12).map((s) => (
                                        <div key={s.id + "legend"} className="flex items-center gap-2">
                                            <span className="inline-block w-3 h-3 rounded" style={{ background: s.done ? "#666666" : s.color, opacity: s.done ? 0.5 : 1 }} />
                                            <span className="truncate" title={`${s.title}${s.location ? " · " + s.location : ""}`}>{timeRangeLabel(s.start, s.end)} · {s.title}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>

                    {showUI && (
                        <div className="rounded-2xl bg-neutral-800/60 border border-neutral-700 p-5">
                            <h2 className="text-lg font-semibold mb-2">Tips</h2>
                            <ul className="list-disc list-inside space-y-1 text-sm text-neutral-300">
                                <li>If popup is blocked, allow popups for this site or try a private window.</li>
                                <li>You can add public calendars via ICS without logging in.</li>
                                <li>Use <em>Load mock day</em> to preview event arcs without any setup.</li>
                                <li>Replace <code>CLIENT_ID</code> at the top with your own; no API key needed.</li>
                            </ul>
                        </div>
                    )}
                </div>
            </div>
        </>
    );
}

function timeRangeLabel(start: Date, end: Date) {
    const opts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
    return `${new Date(start).toLocaleTimeString([], opts)}–${new Date(end).toLocaleTimeString([], opts)}`;
}

// ----------------------------- Dev Tests (console only) -----------------------------
(function runDevTestsOnce() {
    if (typeof window === 'undefined') return; const KEY = '__round_clock_tests_ran__';
    // @ts-ignore
    if (window[KEY]) return; // @ts-ignore
    window[KEY] = true;
    const icsLF = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:20250109T120000Z', 'DTEND:20250109T130000Z', 'SUMMARY:Lunch', 'LOCATION:Cafe', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
    const icsCRLF = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:20250109T080000Z', 'DTEND:20250109T090000Z', 'SUMMARY:Standup', 'LOCATION:Room 1', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const icsDATE = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20250110', 'DTEND;VALUE=DATE:20250111', 'SUMMARY:All Day Thing', 'LOCATION:Somewhere', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
    const icsEmpty = ['BEGIN:VCALENDAR', 'END:VCALENDAR'].join('\n');
    Promise.all([parseICS(icsLF), parseICS(icsCRLF), parseICS(icsDATE), parseICS(icsEmpty)]).then(([a, b, c, d]) => {
        const ok1 = a.length === 1 && a[0].summary === 'Lunch' && a[0].location === 'Cafe';
        const ok2 = b.length === 1 && b[0].summary === 'Standup' && b[0].location === 'Room 1';
        const ok3 = c.length === 1 && c[0].summary === 'All Day Thing' && c[0].location === 'Somewhere' && c[0].start instanceof Date && c[0].end instanceof Date;
        const ok4 = d.length === 0;
        if (ok1 && ok2 && ok3 && ok4) console.log('%c[RoundClock tests] ICS parsing OK (LF, CRLF, DATE, empty)', 'color:#10b981');
        else console.error('[RoundClock tests] ICS parsing FAILED', { a, b, c, d });
    }).catch((e) => console.error('[RoundClock tests] Exception', e));

    const msg = mapGSIError('Failed to open popup window');
    if (/Enable popups/.test(msg)) console.log('%c[RoundClock tests] Popup guidance mapping OK', 'color:#10b981');
    else console.error('[RoundClock tests] Popup mapping FAILED', msg);

    // Additional simple tests for utility behaviour
    const modOk = mod(-90, 720) === 630 && mod(750, 720) === 30;
    if (modOk) console.log('%c[RoundClock tests] mod() OK', 'color:#10b981');
    else console.error('[RoundClock tests] mod() FAILED');
})();
