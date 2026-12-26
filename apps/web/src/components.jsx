import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, AudioLines, Bell, CalendarClock, Crown, Gauge, History, LockKeyhole, MessageCircle, Mic, Sailboat, Send, Sparkles, Trophy, Volume2, X } from 'lucide-react';
import { recordQuestion } from './speech.js';
import { ballColor, ballMark, inningsName, matchPath, overs, request, valueFor } from './api.js';

export function Notice({ children, error = false }) {
  return <p className={error ? 'notice error' : 'notice'} role={error ? 'alert' : 'status'}>{children}</p>;
}

export function TeamBadge({ short, side }) {
  const Emblem = side === 0 ? Sailboat : Crown;
  return <span aria-hidden="true" className={'team-badge team-' + side}>
    <Emblem size={18} /><span>{short?.slice(0, 3) ?? '—'}</span>
  </span>;
}

export function BallPill({ ball }) {
  return <span title={ball.label ?? ('Delivery ' + ball.seq)} className={'ball-pill ' + ballColor(ball)}>{ballMark(ball)}</span>;
}

export function MatchHero({ match, status, frozen, onNotify }) {
  const state = match?.state;
  const teams = state?.teams ?? [];
  const chasing = state?.innings === 2 && !state.result && state.target;
  const chase = state?.scorecards?.[1];
  const remaining = chase ? Math.max(0, state.oversLimit * 6 - chase.legal) : 0;
  const needed = chasing ? Math.max(0, state.target - (chase?.runs ?? 0)) : 0;
  const batting = state?.result ? state.scorecards.flatMap(card => card.batters) : [];
  const highScore = Math.max(0, ...batting.map(player => player.runs));
  const leaders = batting.filter(player => highScore > 0 && player.runs === highScore);
  return <section className="match-hero" aria-label="Match scoreboard">
    <div className="hero-kicker">
      <span className={status === 'live' && !frozen ? 'live-tag glowing' : 'live-tag'}><span className="pulse-dot" />{frozen ? 'Replay' : status === 'live' ? 'Live now' : status === 'offline' ? 'Offline' : status === 'stale' ? 'Feed delayed' : 'Connecting'}</span>
      <span>DEMO MATCH</span><span className="hero-divider" />
      <span>{state?.oversLimit ? state.oversLimit + '-over match' : 'Limited overs'}</span>
      <button className="hero-notify" type="button" onClick={onNotify} aria-label="Wicket notifications" title="Wicket notifications"><Bell size={18} /></button>
    </div>
    <h1>{teams.length === 2 ? teams[0].name + ' vs ' + teams[1].name : 'Live demo match'}</h1>
    <div className="score-grid">
      {[0, 1].map(index => {
        const team = teams[index];
        const card = state?.scorecards?.[index];
        const current = state?.innings === index + 1;
        return <div className={'score-block ' + (current ? 'current-score' : '')} key={index}>
          <TeamBadge short={team?.short} side={index} />
          <div>
            <div className="score-team">{team?.name ?? 'Waiting for teams'}{current && !state.result && <small>{state.firstBallPending && state.nextOver?.innings !== state.innings ? 'Innings complete' : 'Batting'}</small>}</div>
            <div className="score-value">{card ? card.runs + '/' + card.wickets : '—'}</div>
            <div className="score-overs">{card ? (card.overs ?? overs(card.legal)) + ' overs' : 'Yet to bat'}</div>
          </div>
        </div>;
      })}
    </div>
    <div className="hero-facts">
      {state?.result
        ? <span>{state.result}</span>
        : chasing
          ? <span>Target <strong>{state.target}</strong> · <strong>{needed} needed</strong> from {remaining} balls{remaining > 0 && <> · RRR <strong>{(needed * 6 / remaining).toFixed(2)}</strong></>}</span>
          : state?.target
          ? <span>Innings break · Target <strong>{state.target}</strong></span>
          : <span>{state ? inningsName(state.innings) : 'Waiting for the opening delivery'}</span>}
      {leaders.length > 0 && <span>Top score <strong>{highScore}</strong> · {leaders.map(player => player.name).join(', ')}</span>}
      {state?.scorecards?.[state.innings - 1] && <span>Run rate <strong>{Number(state.scorecards[state.innings - 1].runRate ?? 0).toFixed(2)}</strong></span>}
      {state?.cycle && <span>Match {state.cycle}</span>}
    </div>
  </section>;
}

const feedFilters = ['All', 'Highlights', 'Wickets', 'Fours', 'Sixes', 'Overs', 'Innings'];

function ballNotation(ball) {
  const legalBalls = ball.state?.scorecards?.[ball.innings - 1]?.legal;
  const inferred = Number.isInteger(legalBalls) ? (ball.legal ? (legalBalls - 1) % 6 + 1 : legalBalls % 6 + 1) : null;
  const position = ball.ballInOver ?? inferred;
  return position === null ? 'Over ' + ball.over : `${ball.over - 1}.${position}${ball.legal ? '' : ball.extra === 'wide' ? 'wd' : 'nb'}`;
}

function matchesFilter(ball, filter) {
  switch (filter) {
    case 'Highlights': return ball.wicket || ball.batRuns >= 4 || ball.inningsEnded;
    case 'Wickets': return ball.wicket;
    case 'Fours': return ball.batRuns === 4;
    case 'Sixes': return ball.batRuns === 6;
    case 'Overs': return ball.overEnded;
    case 'Innings': return ball.inningsEnded;
    default: return true;
  }
}

function overBalls(balls, latest, over) {
  return balls.filter(ball => ball.cycle === latest.cycle && ball.innings === latest.innings && ball.over === over);
}

export function Feed({ balls, status, summary }) {
  const [features, setFeatures] = useState({});
  const [action, setAction] = useState('');
  const [notice, setNotice] = useState('');
  const [clip, setClip] = useState(null);
  const [loading, setLoading] = useState(null);
  const [voiceFailure, setVoiceFailure] = useState(null);
  const [filter, setFilter] = useState('All');
  const [older, setOlder] = useState(null);
  const audioPlayer = useRef(null);
  const voiceRequest = useRef(null);
  const feedHeading = useRef(null);

  useEffect(() => () => voiceRequest.current?.abort(), []);
  useEffect(() => {
    if (clip) audioPlayer.current?.play().catch(() => {});
  }, [clip]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => request(matchPath + '/ai/features', { signal: controller.signal }).then(setFeatures).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);

  async function requestCommentary() {
    setAction('commentary');
    setNotice('');
    try {
      await request(matchPath + '/ai/commentary', { method: 'POST' });
      setNotice('AI commentary requested for recent and upcoming deliveries.');
    } catch (failure) {
      setNotice(failure.message);
    } finally {
      setAction('');
    }
  }

  async function hearDelivery(seq) {
    voiceRequest.current?.abort();
    audioPlayer.current?.pause();
    window.speechSynthesis?.cancel();
    const controller = new AbortController();
    voiceRequest.current = controller;
    setLoading(seq);
    setClip(null);
    setVoiceFailure(null);
    try {
      const { audio } = await request(matchPath + '/balls/' + seq + '/voice', { method: 'POST', signal: controller.signal });
      if (!controller.signal.aborted) setClip({ seq, audio });
    } catch (error) {
      if (!controller.signal.aborted) setVoiceFailure({ seq, message: error.message });
    } finally {
      if (voiceRequest.current === controller) setLoading(null);
    }
  }

  const latest = balls.at(-1);
  const updated = older ? new Map(balls.map(ball => [ball.seq, ball])) : null;
  const visible = older ? older.balls.map(ball => updated.get(ball.seq) ?? ball) : balls;
  const olderHead = older?.head;
  const recent = visible.filter(ball => matchesFilter(ball, filter)).slice(-24).reverse();
  const tracked = latest ? [latest.over, latest.over - 1].map(over => overBalls(balls, latest, over)).filter(group => group.length) : [];
  const budgetPaused = ['exhausted', 'unavailable'].includes(features.budget);
  const pending = ball => !budgetPaused && !ball.commentaryFailed && features.continuousSince &&
    Date.parse(ball.createdAt) >= Date.parse(features.continuousSince) && Date.now() - Date.parse(ball.createdAt) < 5 * 60_000;
  return <>
    <section className="panel over-panel" aria-labelledby="recent-heading">
      <h2 id="recent-heading">Ball tracker</h2>
      <div className="overs-grid">{tracked.length ? tracked.map((group, index) => {
        const last = group.at(-1);
        const card = last.state?.scorecards?.[last.innings - 1];
        const wickets = card?.bowling?.[last.over - 1]?.wickets ?? group.filter(ball => ball.wicket).length;
        const legalLeft = last.inningsEnded || last.overEnded ? 0 : Math.max(0, 6 - (last.state?.scorecards?.[last.innings - 1]?.legal ?? 0) % 6);
        const runs = last.settledRuns ?? last.state?.scorecards?.[last.innings - 1]?.overRuns;
        return <div className="tracked-over" key={last.over}>
          <div><strong>Over {last.over}</strong><span>{runs ?? group.reduce((total, ball) => total + ball.runs, 0)} runs · {wickets} wkts</span></div>
          <div className="pill-row">
            {group.map(ball => <BallPill key={ball.seq} ball={ball} />)}
            {index === 0 && status !== 'replay' && Array.from({ length: legalLeft }, (_, position) =>
              <span key={position} className="ball-pill empty-ball" aria-label="Legal ball remaining">·</span>)}
          </div>
        </div>;
      }) : <span className="muted">Awaiting a delivery</span>}</div>
    </section>
    {summary?.highlights?.length > 0 && <section className="panel summary-panel" aria-labelledby="summary-heading">
      <div className="section-title"><Sparkles size={19} /><h2 id="summary-heading">{inningsName(summary.innings)} highlights</h2></div>
      <ul>{summary.highlights.map((highlight, index) => <li key={index}>{typeof highlight === 'string' ? highlight : highlight.text ?? highlight.highlight}</li>)}</ul>
      {summary.source && <p className="muted">{summary.source === 'ai' ? 'AI summary' : 'Match data summary'}</p>}
    </section>}
    <section className="panel feed-panel" aria-labelledby="commentary-heading">
      <header className="section-head">
        <div className="section-title"><span className="tile-icon"><AudioLines size={20} /></span><div><h2 id="commentary-heading" ref={feedHeading} tabIndex={-1}>Ball-by-ball</h2></div></div>
        <span className="soft-tag">{status === 'live' ? 'Live feed' : 'Saved feed'}</span>
      </header>
      {status === 'live' && features.demand && <button type="button" className="question-chip" disabled={Boolean(action)} onClick={requestCommentary}>Request AI commentary</button>}
      <div className="feed-filters" aria-label="Commentary filters">
        {feedFilters.map(item => <button key={item} type="button" className="question-chip"
          aria-pressed={item === filter} onClick={() => setFilter(item)}>{item}</button>)}
      </div>
      {olderHead !== undefined && latest && latest.seq > olderHead && <button type="button" className="text-button"
        onClick={() => { setOlder(null); feedHeading.current?.focus(); }}>
        Back to live · {latest.seq - olderHead} new {latest.seq - olderHead === 1 ? 'delivery' : 'deliveries'}
      </button>}
      {budgetPaused && <Notice>AI generation is paused. Verified match data remains live.</Notice>}
      {notice && <Notice>{notice}</Notice>}
      {!recent.length && <Notice>{latest ? 'No recent deliveries match this filter.' : 'Commentary will appear after the first delivery.'}</Notice>}
      <ol className="commentary-list" tabIndex={0} aria-label="Recent deliveries" onScroll={event => {
        if (event.currentTarget.scrollTop > 60 && latest) setOlder(current => current ?? { head: latest.seq, balls });
        else if (event.currentTarget.scrollTop < 10) setOlder(null);
      }}>
        {recent.map(ball => <li className={'commentary-row ' + (ball.wicket ? 'wicket-row' : ball.batRuns >= 4 ? 'boundary-row' : '')} key={ball.seq}>
          <div className="ball-index"><span>{ballNotation(ball)}</span><BallPill ball={ball} /></div>
          <div className="commentary-text">
            {(ball.overEnded || ball.inningsEnded) && <div className="over-summary">
              <strong>{ball.inningsEnded ? 'Innings complete' : 'End of over ' + ball.over}</strong> · {ball.settledRuns} runs in the over
            </div>}
            <div className="commentary-top"><strong>{ball.bowler ?? 'Bowler'} to {ball.striker ?? 'batter'}</strong><span>{inningsName(ball.innings)}</span></div>
            <p>{ball.commentary ?? ball.label ?? ('Runs on delivery: ' + (ball.runs ?? 0))}</p>
            <small>{ball.commentarySource === 'ai' ? 'AI commentary' : pending(ball) ? 'Match data · AI pending' : 'Match data'}</small>
            {clip?.seq === ball.seq && <audio controls ref={audioPlayer} onPlay={() => window.speechSynthesis?.cancel()} aria-label={'Commentary for delivery #' + ball.seq} src={'data:audio/mpeg;base64,' + clip.audio} />}
            {voiceFailure?.seq === ball.seq && <small role="status">{voiceFailure.message}</small>}
          </div>
          {status !== 'offline' && features.voice && clip?.seq !== ball.seq && <button type="button" className="icon-button delivery-voice"
            aria-label={(voiceFailure?.seq === ball.seq ? 'Retry audio for delivery #' : 'Listen to delivery #') + ball.seq}
            title="Listen to this delivery" disabled={loading === ball.seq} onClick={() => hearDelivery(ball.seq)}>
            {loading === ball.seq ? <span role="status">…</span> : <Volume2 size={19} />}
          </button>}
        </li>)}
      </ol>
    </section>
  </>;
}

export function Scorecard({ state }) {
  if (!state) return <section className="panel"><h2>Scorecard</h2><Notice>Waiting for match data.</Notice></section>;
  return <section className="panel" aria-labelledby="scorecard-heading">
    <div className="section-title"><span className="tile-icon"><CalendarClock size={20} /></span><div><h2 id="scorecard-heading">Scorecard</h2><p className="muted">Match {state.cycle}</p></div></div>
    {state.teams.map((team, index) => {
      const card = state.scorecards[index];
      return <article className="innings-card" key={team.short}>
        <div className="innings-head"><TeamBadge short={team.short} side={index} /><div><h3>{team.name}</h3><span className="muted">{inningsName(index + 1)}</span></div><strong>{card ? card.runs + '/' + card.wickets : 'Yet to bat'}</strong></div>
        {card && <>
          <div className="table-wrapper"><table><thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">Status</th></tr></thead>
            <tbody>{card.batters.map(batter => <tr key={batter.name}><th scope="row">{batter.name}</th><td>{batter.runs}</td><td>{batter.balls}</td><td>{batter.fours}</td><td>{batter.sixes}</td><td>{batter.out ? 'Out' : batter.balls ? 'Not out' : '—'}</td></tr>)}</tbody></table></div>
          <p className="muted">Extras {card.extras} · {card.overs} overs</p>
          {card.bowling?.length > 0 && <div className="table-wrapper"><table><thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col">Runs</th><th scope="col">Wickets</th></tr></thead>
            <tbody>{card.bowling.map((bowler, index) => <tr key={index}><th scope="row">{bowler.name}</th><td>{overs(bowler.legal)}</td><td>{bowler.runs}</td><td>{bowler.wickets}</td></tr>)}</tbody></table></div>}
        </>}
      </article>;
    })}
  </section>;
}

function upcomingOver(state) {
  if (!state) return null;
  if (state.nextOver) return state.nextOver;
  const legal = state.scorecards[state.innings - 1]?.legal ?? 0;
  const over = Math.floor(legal / 6) + 2;
  if (over <= state.oversLimit) return { cycle: state.cycle, innings: state.innings, over };
  if (state.innings === 1) return { cycle: state.cycle, innings: 2, over: 1 };
  return { cycle: state.cycle + 1, innings: 1, over: 1 };
}

export function PredictionCard({ auth, onAuth, state, receipts, refreshReceipts, expanded = false, replay = false }) {
  const [bucket, setBucket] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const over = upcomingOver(state);
  const open = Boolean(state?.nextOver);
  const activeReceipt = receipts.find(item =>
    Number(item.cycle) === over?.cycle && Number(item.innings) === over?.innings && Number(item.over) === over?.over);
  const key = over ? [over.cycle, over.innings, over.over].join('/') : '';
  const canPredict = over && !activeReceipt;
  const selection = feedback?.key === key ? feedback : null;

  useEffect(() => {
    setBucket('');
  }, [key]);

  async function submit(event) {
    event.preventDefault();
    if (!auth) return onAuth();
    if (!over || !open || !bucket || busy) return;
    setBusy(true);
    try {
      await request(matchPath + '/predictions', {
        token: auth.token,
        body: { cycle: over.cycle, innings: over.innings, over: over.over, bucket },
      });
      setFeedback({ key, text: 'Prediction recorded.' });
      refreshReceipts();
    } catch (error) {
      setFeedback({ key, text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  return <section className={'panel feature-panel ' + (expanded ? 'expanded' : '')} aria-labelledby="prediction-heading">
    <div className="section-title"><span className="tile-icon amber-icon"><Trophy size={19} /></span><div><h2 id="prediction-heading">Over predictor</h2><p className="muted">Call the run total</p></div></div>
    {over && <div className="prediction-over"><strong>Over {over.over}</strong><span>{replay && 'Live · '}{inningsName(over.innings)} · {over.cycle !== state?.cycle ? 'Upcoming match ' : 'Match '}{over.cycle}</span></div>}
    {!over && <Notice>Waiting for the next over.</Notice>}
    {activeReceipt && <p className="receipt-status"><LockKeyhole size={15} /> Your pick: {activeReceipt.bucket} runs</p>}
    {canPredict && <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className="sr-only">Runs in Over {over.over}</legend>
        <div className="buckets">{['0-5', '6-10', '11+'].map((value, index) => <label className="bucket" key={value}>
          <input className="sr-only" type="radio" name="bucket" value={value} checked={bucket === value} onChange={() => setBucket(value)} />
          <span><strong>{['0–5', '6–10', '11+'][index]}</strong><small>runs</small></span>
        </label>)}</div>
      </fieldset>
      <button className="primary-button full-button" disabled={busy || Boolean(auth && (!bucket || !open))}>
        {busy ? 'Saving…' : !auth ? 'Sign in to predict' : open ? 'Lock my prediction' : 'Waiting for the next over'}<ArrowRight size={16} />
      </button>
      {auth && !open && <p className="muted predictor-window">Choose in advance and submit when the window opens.</p>}
    </form>}
    {selection && <Notice error={selection.error}>{selection.text}</Notice>}
    {expanded && <div className="receipts">
      <h3>Prediction receipts</h3>
      {auth ? receipts.length === 0 && <Notice>Your saved predictions will appear here.</Notice> : <Notice>Sign in to see your receipts.</Notice>}
      {receipts.length > 0 && <div className="table-wrapper"><table><thead><tr><th scope="col">Match</th><th scope="col">Innings</th><th scope="col">Over</th><th scope="col">Pick</th><th scope="col">Outcome</th></tr></thead>
        <tbody>{receipts.map(item => <tr key={item.id ?? [item.cycle, item.innings, item.over].join('/')}><td>{item.cycle}</td><td>{item.innings}</td><td>{item.over}</td><td>{item.bucket}</td><td>{item.voidedSeq != null ? 'Voided at #' + item.voidedSeq : item.points == null ? item.lockedSeq != null ? 'Locked' : 'Pending' : item.points + ' pts'}{item.actualRuns != null && ' · ' + item.actualRuns + ' runs'}{item.lockedSeq != null && ' · locked at #' + item.lockedSeq}</td></tr>)}</tbody></table></div>}
    </div>}
  </section>;
}

export function AskCard({ auth, onOpenEvidence }) {
  const [question, setQuestion] = useState('');
  const [response, setResponse] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [openingEvidence, setOpeningEvidence] = useState(false);
  const [transcription, setTranscription] = useState(false);
  const recording = useRef(null);
  const recognition = useRef(null);
  const voice = window.SpeechRecognition ?? window.webkitSpeechRecognition;

  useEffect(() => {
    const controller = new AbortController();
    request(matchPath + '/ai/features', { signal: controller.signal })
      .then(features => setTranscription(features.transcription)).catch(() => {});
    return () => {
      controller.abort();
      recording.current?.abort();
      recognition.current?.abort();
    };
  }, []);

  const canRecord = transcription && navigator.mediaDevices?.getUserMedia && window.MediaRecorder &&
    window.AudioContext && window.OfflineAudioContext;

  async function startSarvamVoice() {
    const controller = new AbortController();
    recording.current = controller;
    setListening(true);
    try {
      const wav = await recordQuestion(controller.signal);
      const result = await fetch(matchPath + '/voice/question', {
        method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal: controller.signal,
      });
      if (!result.ok) throw new Error();
      const { transcript } = await result.json();
      setQuestion(transcript);
    } catch {
      if (!controller.signal.aborted) {
        setTranscription(false);
        setError(voice ? 'Sarvam transcription is unavailable. Try the microphone again or type your question.' : 'Could not transcribe the recording. Please type your question.');
      }
    } finally {
      if (!controller.signal.aborted) setListening(false);
    }
  }

  function startVoice() {
    if (listening) return;
    setError('');
    if (canRecord) return startSarvamVoice();
    if (!voice) return;
    const listener = new voice();
    listener.lang = 'en-IN';
    listener.onresult = event => setQuestion(event.results[0][0].transcript);
    listener.onerror = () => setError('Could not hear a question. Check your microphone or type it below.');
    listener.onend = () => setListening(false);
    try {
      listener.start();
      recognition.current = listener;
      setListening(true);
    } catch {
      setError('Voice input could not start. You can type your question.');
    }
  }

  async function openEvidence(seq) {
    setOpeningEvidence(true);
    setError('');
    try {
      await onOpenEvidence(seq);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setOpeningEvidence(false);
    }
  }

  async function ask(text) {
    if (!text.trim() || busy) return;
    setQuestion(text);
    setBusy(true);
    setError('');
    setResponse(null);
    try {
      const data = await request(matchPath + '/ask', { token: auth?.token, body: { question: text } });
      setResponse(data);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel feature-panel" aria-labelledby="ask-heading">
    <div className="section-title"><span className="tile-icon"><Sparkles size={19} /></span><div><h2 id="ask-heading">Ask the match</h2><p className="muted">Answers backed by match data</p></div></div>
    <div className="question-chips">{['What is the score?', 'How many wickets have fallen?'].map(text =>
      <button type="button" className="question-chip" key={text} disabled={busy} onClick={() => ask(text)}>{text}</button>)}</div>
    <form className="input-row" onSubmit={event => { event.preventDefault(); ask(question); }}>
      <label className="sr-only" htmlFor="match-question">Ask a match question</label>
      <input id="match-question" value={question} maxLength={350} onChange={event => setQuestion(event.target.value)} placeholder="Ask about this match…" />
      {(canRecord || voice) && <button type="button" className="icon-button" aria-label="Speak a question" disabled={listening || busy} onClick={startVoice}><Mic size={17} /></button>}
      <button className="icon-button send-button" aria-label="Send question" disabled={!question.trim() || busy}><Send size={17} /></button>
    </form>
    {listening && <Notice>Listening for your question…</Notice>}
    {busy && <Notice>Checking the scorecard…</Notice>}
    {error && <Notice error>{error}</Notice>}
    {response && <div className="answer" role="status">
      <p>{response.answer}</p>
      {window.speechSynthesis && window.SpeechSynthesisUtterance && <button className="text-button" type="button"
        onClick={() => {
          document.querySelectorAll('audio').forEach(player => player.pause());
          window.speechSynthesis.cancel();
          const answer = new SpeechSynthesisUtterance(response.answer);
          answer.lang = 'en-IN';
          window.speechSynthesis.speak(answer);
        }}><Volume2 size={16} /> Listen to answer</button>}
      <small>{response.source === 'ai' ? 'AI answer' : response.source === 'unsupported' ? 'Unsupported question' : 'Match data answer'}{response.seq ? ' · Delivery #' + response.seq : ''}</small>
      {Array.isArray(response.evidence) && <ul>{response.evidence.slice(0, 5).map((item, index) =>
        <li key={index}>{Number.isSafeInteger(item?.seq) && item.seq > 0
          ? <button className="text-button" type="button" disabled={openingEvidence || busy} onClick={() => openEvidence(item.seq)}>{item.label || 'Delivery #' + item.seq}</button>
          : typeof item === 'string' ? item : item?.label ?? JSON.stringify(item)}</li>)}</ul>}
    </div>}
  </section>;
}

export function Leaderboard({ rows, error }) {
  return <section className="panel" aria-labelledby="leaderboard-heading">
    <div className="section-title"><span className="tile-icon amber-icon"><Trophy size={20} /></span><div><h2 id="leaderboard-heading">Fan leaderboard</h2><p className="muted">10 points for a correct pick · 3 for an adjacent bucket</p></div></div>
    {error ? <Notice error>{error}</Notice> : !rows.length && <Notice>Scores will appear once fans make predictions and an over is settled.</Notice>}
    {rows.length > 0 && <div className="table-wrapper"><table><thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Predictions</th><th scope="col">Points</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.userId ?? index}><td>{row.rank ?? index + 1}</td><th scope="row">{row.name}</th><td>{row.predictions ?? row.total ?? '—'}</td><td><strong>{row.points}</strong></td></tr>)}</tbody></table></div>}
  </section>;
}

export function Chat({ auth, onAuth, messages, refresh, online }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(event) {
    event.preventDefault();
    if (!auth) return onAuth();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await request(matchPath + '/chat', { body: { text }, token: auth.token });
      setText('');
      refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel" aria-labelledby="chat-heading">
    <div className="section-title"><span className="tile-icon"><MessageCircle size={20} /></span><div><h2 id="chat-heading">Fan chat</h2><p className="muted">Talk about the match with other fans</p></div></div>
    {!messages.length && <Notice>No messages yet.</Notice>}
    <ol className="chat-list" aria-label="Recent messages">
      {messages.map(message => <li key={message.id}>
        <span className="avatar" aria-hidden="true">{(message.name ?? message.user?.name ?? '?').slice(0, 1).toUpperCase()}</span>
        <div><strong>{message.name ?? message.user?.name ?? 'Fan'}</strong>{message.createdAt && <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}<p>{message.text}</p></div>
      </li>)}
    </ol>
    {auth ? <form className="input-row" onSubmit={send}>
      <label className="sr-only" htmlFor="chat-text">Message</label>
      <input id="chat-text" placeholder="Write a message…" maxLength={300} value={text} onChange={event => setText(event.target.value)} />
      <button className="icon-button send-button" aria-label="Send message" disabled={!online || !text.trim() || busy}><Send size={18} /></button>
    </form> : <button type="button" className="secondary-button" onClick={onAuth}>Sign in to chat <ArrowRight size={15} /></button>}
    {error && <Notice error>{error}</Notice>}
  </section>;
}

export function MatchTools({ match, frozen, openSnapshot, metrics, status }) {
  const [seq, setSeq] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const synchronizedAt = typeof metrics.lastSync === 'number' ? new Date(metrics.lastSync) : null;
  const hasSyncTime = synchronizedAt && Number.isFinite(synchronizedAt.getTime());

  useEffect(() => {
    let disposed = false;
    const fetchMetrics = async () => {
      setLoadingMetrics(true);
      try {
        const data = await request(matchPath + '/reliability');
        if (!disposed) setResult(data);
      } catch {
        if (!disposed) setResult(null);
      } finally {
        if (!disposed) setLoadingMetrics(false);
      }
    };
    fetchMetrics();
    const timer = setInterval(fetchMetrics, 10000);
    return () => { disposed = true; clearInterval(timer); };
  }, []);

  async function move(target) {
    if (!target || busy) return;
    setBusy(true);
    setError('');
    try {
      const ball = await openSnapshot(target);
      if (ball) setSeq(String(ball.seq));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="tools-stack">
    <section className="panel" aria-labelledby="history-heading">
      <div className="section-title"><span className="tile-icon"><History size={20} /></span><div><h2 id="history-heading">Match Time Machine</h2><p className="muted">Open the scorecard as it stood after a specific delivery.</p></div></div>
      <form className="input-row" onSubmit={event => { event.preventDefault(); move(seq); }}>
        <label className="sr-only" htmlFor="delivery-seq">Delivery sequence</label>
        <input id="delivery-seq" type="number" min="1" max={match?.lastSeq || undefined} value={seq} placeholder="Delivery number" onChange={event => setSeq(event.target.value)} required />
        <button className="primary-button" disabled={busy}>{busy ? 'Loading…' : 'Open snapshot'}</button>
      </form>
      {match?.lastSeq > 0 && <p className="muted">Delivery numbers 1–{match.lastSeq}</p>}
      {error && <Notice error>{error}</Notice>}
      {frozen && <>
        <div className="question-chips" role="group" aria-label="Historical delivery navigation">
          <button type="button" className="question-chip" disabled={busy || frozen.seq <= 1} onClick={() => move(frozen.seq - 1)}>Previous delivery</button>
          <button type="button" className="question-chip" disabled={busy || frozen.seq >= match?.lastSeq} onClick={() => move(frozen.seq + 1)}>Next delivery</button>
        </div>
        <Scorecard state={frozen.state} />
      </>}
    </section>
    <section className="panel" aria-labelledby="reliability-heading">
      <div className="section-title"><span className="tile-icon"><Gauge size={20} /></span><div><h2 id="reliability-heading">Connection health</h2><p className="muted">{loadingMetrics && !result ? 'Checking stream health…' : 'Browser and server measurements'}</p></div></div>
      <dl className="metrics">
        <div><dt>Connection</dt><dd>{status}</dd></div><div><dt>Last delivery</dt><dd>{valueFor(match?.lastSeq)}</dd></div>
        <div><dt>Last delivery age on arrival</dt><dd>{metrics.latency == null ? '—' : metrics.latency + ' ms'}</dd></div>
        <div><dt>Reconnects</dt><dd>{metrics.reconnects}</dd></div><div><dt>Sequence gaps</dt><dd>{metrics.gaps}</dd></div>
        <div><dt>Missed deliveries recovered</dt><dd>{metrics.recovered}</dd></div>
        <div><dt>Last score synchronized</dt><dd>{hasSyncTime
          ? <time dateTime={synchronizedAt.toISOString()}>{synchronizedAt.toLocaleTimeString()}</time>
          : '—'}</dd></div>
        <div><dt>Pending outbox events</dt><dd>{valueFor(result?.outboxPending)}</dd></div><div><dt>Redis</dt><dd>{typeof result?.redis === 'boolean' ? result.redis ? 'Connected' : 'Unavailable' : valueFor(result?.redis)}</dd></div>
      </dl>
      {!result && !loadingMetrics && <Notice>Server health metrics are temporarily unavailable.</Notice>}
    </section>
  </div>;
}

export function AuthDialog({ open, onClose, onSuccess }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
    if (open) {
      setError('');
      setSignup(false);
    }
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const data = await request('/api/auth/' + (signup ? 'signup' : 'login'), { body: Object.fromEntries(form) });
      event.target.reset();
      onSuccess(data);
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} onCancel={onClose} onClose={onClose} aria-labelledby="auth-title">
    <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Close sign-in"><X size={20} /></button>
    <h2 id="auth-title">{signup ? 'Create your account' : 'Sign in to Krikbuzz'}</h2>
    <p className="muted">{signup ? 'Join the match conversation and make your picks.' : 'Access your predictions and fan chat.'}</p>
    <form className="auth-form" onSubmit={submit}>
      {signup && <label>Display name<input name="name" autoComplete="nickname" required maxLength={80} /></label>}
      <label>Email<input type="email" name="email" autoComplete="email" required /></label>
      <label>Password<input type="password" name="password" autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 8 : undefined} required /></label>
      <button className="primary-button full-button" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
    </form>
    {error && <Notice error>{error}</Notice>}
    <button type="button" className="text-button auth-toggle" onClick={() => { setSignup(!signup); setError(''); }}>{signup ? 'Already have an account? Sign in' : 'New to Krikbuzz? Create an account'}</button>
  </dialog>;
}
