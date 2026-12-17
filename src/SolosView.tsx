import { useEffect, useState } from "react";
import { ChevronRight, ExternalLink, Guitar, Music, X } from "lucide-react";
import { classicalSolos, rockSolos } from "./data/solos";
import type { GuitarTab } from "./data/solos";
import "./solos.css";

type ClassicalSolo = (typeof classicalSolos)[number];
const strings = ["e", "B", "G", "D", "A", "E"];
const durations: Record<number, string> = {
  1: "온음표",
  2: "2분음표",
  4: "4분음표",
  8: "8분음표",
  16: "16분음표",
  32: "32분음표",
};

function TabScore({
  solo,
  onClose,
}: {
  solo: ClassicalSolo;
  onClose: () => void;
}) {
  const [score, setScore] = useState<GuitarTab>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void solo
      .load()
      .then((module) => {
        if (!cancelled) setScore(module.default);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [solo]);

  return (
    <section aria-label={`${solo.title} 타브 악보`}>
      <header className="solo-score-heading">
        <div>
          <h2>{solo.title}</h2>
          <p>
            {solo.artist}
            {score && ` · ${score.meter} · Standard E`}
          </p>
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="타브 닫기"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </header>
      {error ? (
        <p role="alert">타브를 불러오지 못했습니다.</p>
      ) : !score ? (
        <p role="status">불러오는 중</p>
      ) : (
        <div className="solo-tab-grid">
          {score.measures.map((bar, index) => (
            <div
              className="solo-bar"
              role="group"
              key={index}
              aria-label={`${index + 1}마디`}
            >
              <span className="solo-bar-number">{index + 1}</span>
              <div className="solo-staff">
                <div className="solo-string-names" aria-hidden="true">
                  {strings.map((name) => (
                    <span key={name}>{name}</span>
                  ))}
                </div>
                {bar.map((event, beat) => (
                  <div
                    className="solo-tab-event"
                    key={beat}
                    style={{
                      flexGrow: (event.dotted ? 48 : 32) / event.duration,
                    }}
                    title={`${event.dotted ? "점" : ""}${durations[event.duration] ?? ""}${event.notes.length ? "" : " 쉼"}`}
                  >
                    {strings.map((name, row) => {
                      const note = event.notes.find(
                        (note) => note.string === row + 1,
                      );
                      return (
                        <span key={name}>
                          {note && (
                            <b
                              aria-label={`${row + 1}번 현 ${note.fret}프렛${note.tied ? " 붙임줄" : ""}`}
                            >
                              {note.tied ? `(${note.fret})` : note.fret}
                            </b>
                          )}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="solo-credit">
        {solo.edition} ·{" "}
        <a href={solo.source} target="_blank" rel="noreferrer">
          TabCraft 편곡·운지
        </a>
        {" · "}
        <a
          href={`https://creativecommons.org/licenses/by-sa/${solo.license}/`}
          target="_blank"
          rel="noreferrer"
        >
          CC BY-SA {solo.license}
        </a>
      </p>
    </section>
  );
}

export default function SolosView() {
  const [category, setCategory] = useState<"rock" | "classical">("rock");
  const [open, setOpen] = useState<ClassicalSolo>();
  return (
    <div className="solos-view">
      <div
        className="panel-tabs solo-categories"
        role="group"
        aria-label="솔로 장르"
      >
        <button
          type="button"
          aria-pressed={category === "rock"}
          onClick={() => setCategory("rock")}
        >
          <Guitar size={16} aria-hidden="true" /> 록
        </button>
        <button
          type="button"
          aria-pressed={category === "classical"}
          onClick={() => setCategory("classical")}
        >
          <Music size={16} aria-hidden="true" /> 클래식
        </button>
      </div>
      {category === "rock" ? (
        <ul className="solo-list">
          {rockSolos.map(({ title, artist, url }) => (
            <li key={title}>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                aria-label={`${title} 타브 · Songsterr 새 탭`}
              >
                <span>
                  <strong>{title}</strong>
                  <span>{artist}</span>
                </span>
                <ExternalLink size={17} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      ) : open ? (
        <TabScore
          key={open.id}
          solo={open}
          onClose={() => setOpen(undefined)}
        />
      ) : (
        <ul className="solo-list">
          {classicalSolos.map((solo) => (
            <li key={solo.id}>
              <button type="button" onClick={() => setOpen(solo)}>
                <span>
                  <strong>{solo.title}</strong>
                  <span>{solo.artist}</span>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
