import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  SlidersHorizontal,
  Mic,
  RotateCcw,
  Square,
  Bookmark,
  Volume2,
  X,
} from "lucide-react";
import { tunings } from "./data/tunings";
import { TunerAudio, playReference } from "./lib/audio";
import { detectStringPitch, detectPolyphonic } from "./lib/pitch";
import { PitchTracker } from "./lib/pitch-tracker";
import type { TrackedPitch } from "./lib/pitch-tracker";
type TrackedString = TrackedPitch & { cents: number };
import { frequencyToMidi, midiToFrequency, noteName } from "./lib/theory";
import "./tuner.css";

type Patch = {
  tuningId?: string;
  customStrings?: number[] | null;
  a4?: number;
};
export interface TunerViewProps {
  tuningId: string;
  customStrings: number[] | null;
  a4: number;
  onChange: (patch: Patch) => void;
  favorites: string[];
  onFavorite: (id: string) => void;
  onActiveChange?: (active: boolean) => void;
  visible?: boolean;
}
const groups = [
  { id: "guitar-6", name: "기타 · 6현" },
  { id: "guitar-7", name: "기타 · 7현" },
  { id: "guitar-8", name: "기타 · 8현" },
  { id: "bass-4", name: "베이스 · 4현" },
  { id: "bass-5", name: "베이스 · 5현" },
  { id: "bass-6", name: "베이스 · 6현" },
];
const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));
const signed = (value: number) => {
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
};
function inputError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError")
    return "오디오 입력 권한이 필요합니다. 주소창의 사이트 권한에서 마이크를 허용한 뒤 다시 시작해 주세요.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return "오디오 입력 장치를 찾지 못했습니다. 인터페이스 또는 마이크를 연결해 주세요.";
  if (name === "NotReadableError" || name === "TrackStartError")
    return "입력 장치를 열지 못했습니다. 다른 앱의 장치 사용 여부와 운영체제 입력 설정을 확인해 주세요.";
  if (name === "OverconstrainedError")
    return "선택한 입력 장치를 사용할 수 없습니다. 기본 입력 또는 다른 장치를 선택해 주세요.";
  if (name === "SecurityError")
    return "브라우저가 오디오 입력을 차단했습니다. HTTPS 주소와 사이트 권한을 확인해 주세요.";
  return error instanceof Error
    ? error.message
    : "오디오 입력을 시작하지 못했습니다. 연결과 권한을 확인해 주세요.";
}

// Fixed dial artwork stays out of the audio frame render loop.
const dial = (
  <g>
    {Array.from({ length: 51 }, (_, i) => {
      const value = (i - 25) * 2;
      const major = i % 5 === 0;
      return (
        <line
          key={i}
          transform={`rotate(${value * 1.24} 180 198)`}
          x1="180"
          x2="180"
          y1="32"
          y2={major ? 55 : 43}
          stroke={
            Math.abs(value) <= 4
              ? "var(--signal)"
              : major
                ? "var(--ink)"
                : "var(--guide)"
          }
          strokeWidth={value === 0 ? 3 : major ? 1.8 : 1}
        />
      );
    })}
    {[-50, -25, 0, 25, 50].map((v) => {
      const angle = (v * 1.24 * Math.PI) / 180;
      return (
        <text
          key={v}
          x={180 + 183 * Math.sin(angle)}
          y={198 - 183 * Math.cos(angle) + 5}
          textAnchor="middle"
          fill={v === 0 ? "var(--accent-ink)" : "var(--muted)"}
          fontSize="15"
          fontWeight={v === 0 ? 700 : 500}
        >
          {v > 0 ? "+" : ""}
          {v}
        </text>
      );
    })}
  </g>
);

export default function TunerView({
  tuningId,
  customStrings,
  a4,
  onChange,
  favorites,
  onFavorite,
  onActiveChange,
  visible = true,
}: TunerViewProps) {
  const tuning = tunings.find((item) => item.id === tuningId) ?? tunings[0];
  const strings = customStrings ?? tuning.strings;
  const frequencies = useMemo(
    () => strings.map((midi) => midiToFrequency(midi, a4)),
    [strings, a4],
  );
  const group = `${tuning.instrument}-${tuning.strings.length}`;
  const available = tunings.filter(
    (item) => `${item.instrument}-${item.strings.length}` === group,
  );
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const [settingsPanel, setSettingsPanel] = useState<"input" | "tuning">(
    "input",
  );
  const [mode, setMode] = useState<"single" | "poly">("single");
  const [target, setTarget] = useState<number | "auto">("auto");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [channel, setChannel] = useState<"mix" | "left" | "right">("left");
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [pitch, setPitch] = useState<TrackedPitch | null>(null);
  const [poly, setPoly] = useState<Array<TrackedString | null>>([]);
  const [level, setLevel] = useState(0);
  const [clipping, setClipping] = useState(false);
  const [reference, setReference] = useState<number | null>(null);
  const audio = useRef<TunerAudio | null>(null);
  const request = useRef(0);
  const [tracker] = useState(() => new PitchTracker());
  const polyTrackers = useRef<PitchTracker[]>([]);
  const meterEnvelope = useRef({ level: 0, time: 0 });
  const clipUntil = useRef(0);
  const suppressUntil = useRef(0);
  const toneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onActive = useRef(onActiveChange);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  onActive.current = onActiveChange;
  const settings = useRef({ frequencies, mode });
  settings.current = { frequencies, mode };

  const clearReadings = useCallback(() => {
    setPitch(null);
    setPoly([]);
    tracker.reset();
    polyTrackers.current = [];
  }, [tracker]);
  useLayoutEffect(() => {
    audio.current?.setMonitoring(visible);
    if (!visible) {
      clearReadings();
      meterEnvelope.current = { level: 0, time: 0 };
      clipUntil.current = 0;
      setLevel(0);
      setClipping(false);
    }
  }, [visible, clearReadings]);
  const refreshDevices = useCallback(async () => {
    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
          (device) => device.kind === "audioinput",
        );
        setDevices(inputs);
      }
    } catch {
      /* Labels can remain unavailable until the user grants input access. */
    }
  }, []);
  useEffect(() => {
    void refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", refreshDevices);
    return () =>
      navigator.mediaDevices?.removeEventListener(
        "devicechange",
        refreshDevices,
      );
  }, [refreshDevices]);
  useEffect(() => {
    clearReadings();
  }, [tuningId, customStrings, a4, mode, clearReadings]);
  useEffect(() => {
    setTarget("auto");
  }, [tuningId, customStrings]);
  useEffect(() => {
    onActive.current?.(active || starting);
  }, [active, starting]);
  useEffect(
    () => () => {
      request.current++;
      audio.current?.stop();
      if (toneTimer.current) clearTimeout(toneTimer.current);
      onActive.current?.(false);
    },
    [],
  );

  const stop = useCallback(() => {
    request.current++;
    audio.current?.stop();
    setActive(false);
    setStarting(false);
    setLevel(0);
    meterEnvelope.current = { level: 0, time: 0 };
    setClipping(false);
    clearReadings();
  }, [clearReadings]);
  useEffect(() => {
    window.addEventListener("juno:stop-tuner", stop);
    return () => window.removeEventListener("juno:stop-tuner", stop);
  }, [stop]);
  async function start(nextDevice = deviceId, nextChannel = channel) {
    setError("");
    if (!window.isSecureContext) {
      setError(
        "오디오 입력은 HTTPS 또는 localhost에서 사용할 수 있습니다. 배포된 HTTPS 주소로 접속해 주세요.",
      );
      return;
    }
    const currentRequest = ++request.current;
    setStarting(true);
    clearReadings();
    audio.current ??= new TunerAudio();
    audio.current.setMonitoring(visibleRef.current);
    try {
      await audio.current.start(
        (frame) => {
          if (request.current !== currentRequest) return;
          const now = performance.now();
          const envelope = meterEnvelope.current;
          const elapsed = envelope.time ? now - envelope.time : 80;
          const displayLevel = Math.max(
            frame.level,
            envelope.level * Math.exp(-elapsed / 220),
          );
          meterEnvelope.current = { level: displayLevel, time: now };
          setLevel(displayLevel);
          if (frame.clipped) clipUntil.current = now + 1500;
          setClipping(now < clipUntil.current);
          if (now < suppressUntil.current) {
            clearReadings();
            return;
          }
          const current = settings.current;
          if (current.mode === "poly") {
            if (polyTrackers.current.length !== current.frequencies.length) {
              polyTrackers.current = current.frequencies.map(
                () =>
                  new PitchTracker({
                    attackConfidence: 0.74,
                    sustainConfidence: 0.66,
                    holdMs: 950,
                    confirmCents: 18,
                  }),
              );
            }
            const estimates = detectPolyphonic(
              frame.samples,
              frame.sampleRate,
              current.frequencies,
              polyTrackers.current.map((tracker) =>
                tracker.recentFrequency(now),
              ),
            );
            setPoly(
              estimates.map((estimate, index) => {
                const tracked = polyTrackers.current[index].update(
                  estimate,
                  now,
                  frame.level,
                );
                return tracked
                  ? {
                      ...tracked,
                      cents:
                        1200 *
                        Math.log2(
                          tracked.frequency / current.frequencies[index],
                        ),
                    }
                  : null;
              }),
            );
          } else {
            const found = detectStringPitch(
              frame.samples,
              frame.sampleRate,
              current.frequencies,
            );
            setPitch(
              tracker.update(found, now, frame.level, current.frequencies),
            );
          }
        },
        nextDevice || undefined,
        nextChannel,
      );
      if (request.current !== currentRequest) return;
      setActive(true);
      void refreshDevices();
    } catch (failure) {
      if (request.current === currentRequest) {
        setError(inputError(failure));
        setActive(false);
      }
    } finally {
      if (request.current === currentRequest) setStarting(false);
    }
  }
  function changeInput(
    nextDevice: string,
    nextChannel: "mix" | "left" | "right",
  ) {
    const resume = active || starting;
    setError("");
    setDeviceId(nextDevice);
    setChannel(nextChannel);
    if (resume) void start(nextDevice, nextChannel);
  }
  async function sound(index: number) {
    if (toneTimer.current) clearTimeout(toneTimer.current);
    setReference(index);
    suppressUntil.current = performance.now() + 1600;
    clearReadings();
    toneTimer.current = setTimeout(() => {
      setReference(null);
    }, 1400);
    try {
      await playReference(frequencies[index]);
    } catch (failure) {
      setError(inputError(failure));
      setReference(null);
    }
  }
  const nearest = pitch
    ? frequencies.reduce(
        (best, frequency, index) =>
          Math.abs(Math.log2(pitch.frequency / frequency)) <
          Math.abs(Math.log2(pitch.frequency / frequencies[best]))
            ? index
            : best,
        0,
      )
    : 0;
  const targetIndex =
    target === "auto" ? nearest : Math.min(target, strings.length - 1);
  const targetFrequency = frequencies[targetIndex];
  const targetNote = noteName(strings[targetIndex]);
  const cents = pitch
    ? 1200 * Math.log2(pitch.frequency / targetFrequency)
    : null;
  const inTune = cents !== null && !pitch?.held && Math.abs(cents) <= 4;
  const measuredMidi = pitch
    ? Math.round(frequencyToMidi(pitch.frequency, a4))
    : null;
  const meter =
    level > 0 ? clamp(((20 * Math.log10(level) + 80) / 80) * 100, 0, 100) : 0;
  const detectedCount = poly.filter((result) => result && !result.held).length;
  const favorited = favorites.includes(tuning.id);

  return (
    <div className="tuner-view">
      <div className="tuner-toolbar">
        <div className="tuner-preset-row">
          <label>
            <select
              aria-label="악기 종류"
              value={group}
              onChange={(event) => {
                const first = tunings.find(
                  (item) =>
                    `${item.instrument}-${item.strings.length}` ===
                    event.target.value,
                )!;
                onChange({ tuningId: first.id, customStrings: null });
              }}
            >
              {groups.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="tuner-preset-select">
            <select
              aria-label="튜닝 프리셋"
              value={customStrings ? "custom" : tuning.id}
              onChange={(event) =>
                onChange({ tuningId: event.target.value, customStrings: null })
              }
            >
              {customStrings && (
                <option value="custom" disabled>
                  Custom
                </option>
              )}
              {tunings.some((item) => favorites.includes(item.id)) && (
                <optgroup label="즐겨찾기">
                  {tunings
                    .filter((item) => favorites.includes(item.id))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        ★ {item.name}
                      </option>
                    ))}
                </optgroup>
              )}
              <optgroup label={groups.find((item) => item.id === group)?.name}>
                {available.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name.replace(/^Bass \d · |^\d-string /, "")}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <button
            type="button"
            className={`tuner-favorite icon-button ${favorited ? "is-favorite" : ""}`}
            aria-label={favorited ? "튜닝 즐겨찾기 해제" : "튜닝 즐겨찾기 추가"}
            aria-pressed={favorited}
            onClick={() => onFavorite(tuning.id)}
          >
            <Bookmark size={19} fill={favorited ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="segmented tuner-mode" aria-label="튜닝 모드">
          <button
            type="button"
            className={mode === "single" ? "active" : ""}
            aria-pressed={mode === "single"}
            onClick={() => setMode("single")}
          >
            한 현
          </button>
          <button
            type="button"
            className={mode === "poly" ? "active" : ""}
            aria-pressed={mode === "poly"}
            title="동시 튜닝"
            onClick={() => setMode("poly")}
          >
            동시
          </button>
        </div>
      </div>
      <section
        className={`tuner-screen ${active ? "is-listening" : ""}`}
        aria-label={mode === "single" ? "단음 튜너 화면" : "동시 튜너 화면"}
      >
        {mode === "single" ? (
          <>
            <div className="tuner-dial">
              <svg
                viewBox="0 0 360 215"
                role="img"
                aria-label={
                  cents === null
                    ? "측정값 없음"
                    : `${pitch?.held ? "마지막 측정 " : ""}${signed(cents)} 센트`
                }
              >
                {dial}
                {cents !== null && (
                  <g
                    className="tuner-needle"
                    style={{
                      transform: `rotate(${clamp(cents, -50, 50) * 1.24}deg)`,
                    }}
                    fill={
                      pitch?.held
                        ? "var(--guide)"
                        : inTune
                          ? "var(--action)"
                          : "var(--signal)"
                    }
                  >
                    <path d="M175 25h10l-3 10-1 40h-2l-1-40Z" />
                  </g>
                )}
              </svg>
              <div
                className={`tuner-note-area ${inTune ? "is-tuned" : ""} ${pitch?.held ? "is-held" : ""}`}
              >
                {measuredMidi === null || cents === null ? (
                  <>
                    {target === "auto" ? (
                      <svg
                        className="tuner-fork"
                        viewBox="0 0 100 80"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path
                          d="M38 8v28a12 12 0 0 0 24 0V8M50 48v22"
                          strokeWidth="5"
                        />
                        <circle cx="50" cy="70" r="4" fill="currentColor" />
                        <path
                          d="M27 13q-4 10 0 20m46-20q4 10 0 20M18 8q-7 15 0 30M82 8q7 15 0 30"
                          strokeWidth="2.5"
                          stroke="var(--signal)"
                        />
                      </svg>
                    ) : (
                      <div className="tuner-pitch-note target-preview">
                        {noteName(strings[targetIndex], false)}
                        <sub>{Math.floor(strings[targetIndex] / 12) - 1}</sub>
                      </div>
                    )}
                    <span className="tuner-waiting">
                      {starting
                        ? "연결 중"
                        : active
                          ? "신호 대기"
                          : target === "auto"
                            ? `A4 · ${a4} Hz`
                            : `기준음 · ${targetFrequency.toFixed(2)} Hz`}
                    </span>
                  </>
                ) : (
                  <>
                    <div className="tuner-pitch-note">
                      {noteName(measuredMidi, false)}
                      <sub>{Math.floor(measuredMidi / 12) - 1}</sub>
                    </div>
                    <div className="tuner-cents">
                      {pitch?.held ? (
                        <span
                          className="tuner-held-label"
                          title="신호가 약해 마지막 측정값을 잠시 유지합니다. 현재 튜닝 판정이 아닙니다."
                        >
                          마지막 측정
                        </span>
                      ) : inTune ? (
                        <Check size={18} aria-label="정음" />
                      ) : cents < 0 ? (
                        <ArrowUp size={18} aria-label="높이기" />
                      ) : (
                        <ArrowDown size={18} aria-label="낮추기" />
                      )}
                      <span>{signed(cents)} ¢</span>
                    </div>
                  </>
                )}
              </div>
            </div>
            <div className="tuner-measurements">
              {pitch && (
                <>
                  <span>{pitch.frequency.toFixed(2)} Hz</span>
                  <span>
                    기준 {targetNote} · {targetFrequency.toFixed(2)} Hz
                  </span>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="tuner-poly-area">
            {active && (
              <div
                className="tuner-poly-heading"
                aria-label={`${strings.length}개 현 중 ${detectedCount}개 감지`}
              >
                {detectedCount} / {strings.length}
              </div>
            )}
            <div
              className="tuner-poly-grid"
              style={{ "--strings": strings.length } as CSSProperties}
            >
              {strings.map((midi, index) => {
                const result = poly[index] ?? null;
                const tuned =
                  result !== null &&
                  !result.held &&
                  Math.abs(result.cents) <= 5;
                return (
                  <div
                    className={`tuner-poly-string ${result ? "has-signal" : ""} ${tuned ? "is-tuned" : ""} ${result?.held ? "is-held" : ""}`}
                    key={index}
                  >
                    <span className="tuner-string-number">
                      {strings.length - index}번
                    </span>
                    <b>
                      {noteName(midi, false)}
                      <sub>{Math.floor(midi / 12) - 1}</sub>
                    </b>
                    <div className="tuner-mini-gauge">
                      <i
                        style={{
                          bottom: `${50 + clamp(result?.cents ?? 0, -45, 45)}%`,
                          opacity: result ? (result.held ? 0.35 : 1) : 0,
                        }}
                      />
                      <span />
                    </div>
                    <span className="tuner-string-cents">
                      {result ? `${signed(result.cents)} ¢` : "—"}
                    </span>
                    <span className="tuner-string-frequency">
                      {result
                        ? result.held
                          ? "마지막 측정"
                          : `${result.frequency.toFixed(1)} Hz`
                        : "—"}
                    </span>
                    <button
                      type="button"
                      className="tuner-poly-reference"
                      title={`${noteName(midi)} 기준음`}
                      aria-label={`${strings.length - index}번 현 ${noteName(midi)} 기준음 듣기`}
                      onClick={() => void sound(index)}
                    >
                      <Volume2 size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {mode === "single" && (
        <div
          className="tuner-string-picker"
          style={{ "--targets": strings.length + 1 } as CSSProperties}
        >
          <button
            type="button"
            className={target === "auto" ? "selected" : ""}
            onClick={() => setTarget("auto")}
            aria-pressed={target === "auto"}
          >
            자동
          </button>
          {strings.map((midi, index) => (
            <button
              type="button"
              className={
                target === index
                  ? "selected"
                  : pitch && target === "auto" && targetIndex === index
                    ? "detected"
                    : ""
              }
              key={index}
              onClick={() => {
                setTarget(index);
              }}
              aria-pressed={target === index}
              aria-label={`${strings.length - index}번 현 ${noteName(midi)} 선택`}
            >
              <small>{strings.length - index}</small>
              <span>
                {noteName(midi, false)}
                <sub>{Math.floor(midi / 12) - 1}</sub>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="tuner-actions">
        <button
          type="button"
          className="icon-button tuner-settings-trigger"
          title="튜너 설정"
          aria-label="튜너 설정"
          onClick={() => settingsDialog.current?.showModal()}
        >
          <SlidersHorizontal size={19} />
        </button>
        <button
          type="button"
          className={`button tuner-start ${active || starting ? "secondary" : "primary"}`}
          onClick={active || starting ? stop : () => void start()}
          aria-label={active || starting ? "튜너 입력 정지" : "튜너 입력 시작"}
        >
          {active || starting ? <Square size={15} /> : <Mic size={16} />}{" "}
          {starting ? "취소" : active ? "정지" : "시작"}
        </button>
        {mode === "single" ? (
          <button
            type="button"
            className="icon-button tuner-reference"
            title={`${targetNote} 기준음`}
            data-playing={reference !== null}
            aria-label={`${targetNote} 기준음 듣기`}
            onClick={() => void sound(targetIndex)}
          >
            <Volume2 size={21} />
          </button>
        ) : (
          <span />
        )}
      </div>
      <div className="tuner-feedback">
        {reference !== null ? (
          <span className="tuner-reference-status" role="status">
            <Volume2 size={16} />
            {noteName(strings[reference])} ·{" "}
            {frequencies[reference]?.toFixed(2)} Hz
          </span>
        ) : (
          active && (
            <div className={`tuner-level-row ${clipping ? "is-clipping" : ""}`}>
              <Mic size={16} aria-hidden="true" />
              <div
                className="tuner-level-meter"
                role="meter"
                aria-label="입력 레벨"
                aria-valuemin={-80}
                aria-valuemax={0}
                aria-valuenow={
                  level > 0
                    ? Math.max(-80, Math.round(20 * Math.log10(level)))
                    : -80
                }
              >
                <i style={{ width: `${meter}%` }} />
                <b />
              </div>
              <span title={clipping ? "입력 게인을 낮추세요" : "입력 레벨"}>
                {clipping
                  ? "CLIP"
                  : level > 0
                    ? `${Math.max(-80, Math.round(20 * Math.log10(level)))} dBFS`
                    : "−∞ dBFS"}
              </span>
            </div>
          )
        )}
      </div>
      {error && (
        <div className="tuner-error" role="alert">
          {error}
        </div>
      )}

      <dialog
        ref={settingsDialog}
        className="tuner-settings"
        aria-labelledby="tuner-settings-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="section-heading">
          <h2 id="tuner-settings-title">튜너 설정</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="튜너 설정 닫기"
            onClick={() => settingsDialog.current?.close()}
            autoFocus
          >
            <X size={20} />
          </button>
        </div>
        <div className="panel-tabs" role="group" aria-label="설정 분류">
          <button
            type="button"
            aria-pressed={settingsPanel === "input"}
            onClick={() => setSettingsPanel("input")}
          >
            입력
          </button>
          <button
            type="button"
            aria-pressed={settingsPanel === "tuning"}
            onClick={() => setSettingsPanel("tuning")}
          >
            기준음·튜닝
          </button>
        </div>
        <div hidden={settingsPanel !== "input"}>
          <div className="tuner-input-fields">
            <label className="tuner-device-select">
              입력
              <select
                aria-label="오디오 입력 장치"
                value={deviceId}
                onChange={(event) => changeInput(event.target.value, channel)}
              >
                <option value="">기본 입력</option>
                {devices
                  .filter(
                    (device) =>
                      device.deviceId && device.deviceId !== "default",
                  )
                  .map((device, index) => (
                    <option value={device.deviceId} key={device.deviceId}>
                      {device.label || `오디오 입력 ${index + 1}`}
                    </option>
                  ))}
              </select>
            </label>
            <label className="tuner-channel-select">
              채널
              <select
                aria-label="입력 채널"
                value={channel}
                onChange={(event) =>
                  changeInput(
                    deviceId,
                    event.target.value as "mix" | "left" | "right",
                  )
                }
              >
                <option value="left">L · 1</option>
                <option value="right">R · 2</option>
                <option value="mix">L + R</option>
              </select>
            </label>
          </div>
        </div>
        <div
          hidden={settingsPanel !== "tuning"}
          className="tuner-settings-content"
        >
          <div className="tuner-calibration">
            <label htmlFor="tuner-a4">A4</label>
            <div>
              <input
                id="tuner-a4"
                type="number"
                min="430"
                max="450"
                step="1"
                value={a4}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (value >= 430 && value <= 450) onChange({ a4: value });
                }}
              />
              <span>Hz</span>
              <button
                type="button"
                onClick={() => onChange({ a4: 440 })}
                title="440 Hz로 복원"
                aria-label="기준 피치 440 Hz로 복원"
              >
                <RotateCcw size={17} />
              </button>
            </div>
          </div>
          <div className="tuner-custom-heading">
            <p>현별 목표음</p>
            {customStrings && (
              <button
                type="button"
                onClick={() => onChange({ customStrings: null })}
                title="프리셋 복원"
                aria-label="프리셋 복원"
              >
                <RotateCcw size={17} />
              </button>
            )}
          </div>
          <div className="tuner-custom-strings">
            {strings.map((midi, index) => (
              <div key={index}>
                <label>
                  {strings.length - index}번 현
                  <select
                    aria-label={`${strings.length - index}번 현 목표음`}
                    value={midi}
                    onChange={(event) => {
                      const next = [...strings];
                      next[index] = Number(event.target.value);
                      onChange({ customStrings: next });
                    }}
                  >
                    {Array.from({ length: 64 }, (_, i) => i + 21).map(
                      (value) => (
                        <option key={value} value={value}>
                          {noteName(value)}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <button
                  type="button"
                  className={reference === index ? "playing" : ""}
                  aria-label={`${noteName(midi)} 기준음 듣기`}
                  title={`${noteName(midi)} 기준음`}
                  onClick={() => void sound(index)}
                >
                  <Volume2 size={18} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </dialog>
    </div>
  );
}
