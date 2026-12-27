import { MatchHistory, MatchInfo } from './MatchHistory.jsx';
import { LivePlayers } from './LivePlayers.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowRight, Bell, ChevronRight, Clock3, Download, History, Info, ListOrdered, LogIn, LogOut, MessageCircle, Radio, Sparkles, Trophy, WifiOff, X } from 'lucide-react';
import { loadSnapshot, matchPath, readStorage, request, writeStorage } from './api.js';
import { AskCard, AuthDialog, Chat, Feed, Leaderboard, MatchHero, ConnectionHealth, PredictionCard, Scorecard } from './components.jsx';
import { useMatch } from './useMatch.js';
import './styles.css';

const navigation = [
  { key: 'live', label: 'Live feed', icon: Radio },
  { key: 'scorecard', label: 'Scorecard', icon: ListOrdered },
  { key: 'info', label: 'Match Info', icon: Info },
  { key: 'predictions', label: 'Predictions', icon: Trophy },
  { key: 'ask', label: 'Ask', icon: Sparkles },
  { key: 'leaderboard', label: 'Leaderboard', icon: Activity },
  { key: 'chat', label: 'Fan chat', icon: MessageCircle },
  { key: 'tools', label: 'Time Machine', icon: History },
];
const accountKey = 'krikbuzz-account-v1';

function mergeMessages(old, incoming) {
  const entries = new Map([...old, ...incoming].map(message => [message.id, message]));
  return [...entries.values()]
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || Number(a.id) - Number(b.id))
    .slice(-60);
}

function tabFromHash() {
  const requested = location.hash.slice(1);
  return navigation.some(tab => tab.key === requested) ? requested : 'live';
}

function InstallApp() {
  const [prompt, setPrompt] = useState(null);
  const [installed, setInstalled] = useState(false);
  const dialog = useRef(null);
  const agent = navigator.userAgent;
  const appleMobile = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  const macSafari = /Macintosh/.test(agent) && /Version\/[\d.]+.*Safari\//.test(agent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  useEffect(() => {
    function capture(event) {
      event.preventDefault();
      setPrompt(event);
    }
    function installed() { setPrompt(null); setInstalled(true); }
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  if (standalone || installed || (!prompt && !appleMobile && !macSafari)) return null;

  async function install() {
    if (prompt) {
      setPrompt(null);
      await prompt.prompt();
    } else {
      dialog.current.showModal();
    }
  }

  return <>
    <button className="secondary-button install-button" type="button" aria-label="Install Krikbuzz Live" title="Install Krikbuzz Live" onClick={install}>
      <Download size={16} aria-hidden="true" /><span>Install</span>
    </button>
    <dialog ref={dialog} className="install-dialog" aria-labelledby="install-title">
      <form method="dialog">
        <button className="icon-button dialog-close" type="submit" aria-label="Close install instructions"><X size={20} /></button>
      </form>
      <h2 id="install-title">Install Krikbuzz Live</h2>
      <ol>
        <li>{appleMobile ? <>In Safari, tap <strong>Share</strong> in the toolbar or Page Menu.</> : <>In Safari, click <strong>Share</strong> in the toolbar.</>}</li>
        {appleMobile ? <>
          <li>Choose <strong>Add to Home Screen</strong>.</li>
          <li>Turn on <strong>Open as Web App</strong> if it appears, then tap <strong>Add</strong>.</li>
        </> : <>
          <li>Choose <strong>Add to Dock</strong>, then click <strong>Add</strong>.</li>
        </>}
      </ol>
    </dialog>
  </>;
}

function applicationKey(value) {
  const encoded = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')), char => char.charCodeAt(0));
}

function App() {
  const { match, balls, status, lastEvent, catchup, setCatchup, summary, metrics } = useMatch();
  const [tab, setTab] = useState(tabFromHash);
  const [auth, setAuth] = useState(() => readStorage(accountKey, null));
  const [authOpen, setAuthOpen] = useState(false);
  const [frozen, setFrozen] = useState(null);
  const snapshotNotice = useRef(null);
  const focusSnapshot = useRef(false);
  const snapshotRequest = useRef(null);
  const mainContent = useRef(null);

  useEffect(() => {
    if (!frozen || !focusSnapshot.current) return;
    focusSnapshot.current = false;
    snapshotNotice.current?.focus();
  }, [frozen]);

  const openSnapshot = useCallback(async (seq, fromEvidence = false) => {
    snapshotRequest.current?.abort();
    const controller = new AbortController();
    snapshotRequest.current = controller;
    const sourceTab = location.hash;
    try {
      const ball = await loadSnapshot(seq, controller.signal);
      if (controller.signal.aborted || location.hash !== sourceTab) return null;
      focusSnapshot.current = fromEvidence;
      setFrozen(ball);
      if (fromEvidence) location.hash = 'tools';
      return ball;
    } catch (failure) {
      if (!controller.signal.aborted) throw failure;
      return null;
    } finally {
      if (snapshotRequest.current === controller) snapshotRequest.current = null;
    }
  }, []);

  function returnToLive(event) {
    snapshotRequest.current?.abort();
    setFrozen(null);
    mainContent.current?.classList.toggle('pointer-return', event?.detail > 0);
    mainContent.current?.focus();
  }

  const [savedReceipts, setSavedReceipts] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardError, setLeaderboardError] = useState('');
  const [messages, setMessages] = useState([]);
  const [storedSummary, setStoredSummary] = useState(null);
  const [catchupResult, setCatchupResult] = useState(null);
  const [notifyStatus, setNotifyStatus] = useState('');
  const [notifyBusy, setNotifyBusy] = useState(false);
  const token = auth?.token;
  const receipts = token && savedReceipts?.token === token ? savedReceipts.rows : [];
  const currentCycle = match?.state?.cycle;
  const lastBall = balls.at(-1);
  const predictionUpdateSeq = lastBall?.firstInOver || lastBall?.inningsEnded ? lastBall.seq : null;

  useEffect(() => {
    function update() { snapshotRequest.current?.abort(); setTab(tabFromHash()); }
    window.addEventListener('hashchange', update);
    return () => { snapshotRequest.current?.abort(); window.removeEventListener('hashchange', update); };
  }, []);

  const refreshReceipts = useCallback(async () => {
    if (!token) return;
    try {
      const data = await request(matchPath + '/predictions', { token });
      setSavedReceipts({ token, rows: data.predictions ?? [] });
    } catch {
      // The latest successful receipts remain visible during reconnection.
    }
  }, [token]);

  const refreshChat = useCallback(async () => {
    try {
      const data = await request(matchPath + '/chat', { token });
      setMessages(old => mergeMessages(old, data.messages ?? []));
    } catch {
      // Retain messages already received during this session.
    }
  }, [token]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await request(matchPath + '/leaderboard');
      setLeaderboard(data.leaderboard ?? []);
      setLeaderboardError('');
    } catch (error) {
      setLeaderboardError(error.message);
    }
  }, []);

  useEffect(() => {
    refreshReceipts();
    refreshChat();
    refreshLeaderboard();
  }, [refreshReceipts, refreshChat, refreshLeaderboard]);

  useEffect(() => {
    if (!lastEvent) return;
    if (lastEvent.type === 'chat' && lastEvent.message) {
      setMessages(old => mergeMessages(old, [lastEvent.message]));
    }
    if (lastEvent.type === 'leaderboard' || lastEvent.type === 'connected') {
      refreshLeaderboard();
      refreshReceipts();
    }
    if (lastEvent.type === 'connected') refreshChat();
  }, [lastEvent, refreshLeaderboard, refreshReceipts, refreshChat]);

  useEffect(() => {
    if (predictionUpdateSeq) refreshReceipts();
  }, [predictionUpdateSeq, refreshReceipts]);

  useEffect(() => {
    if (!currentCycle) return;
    const controller = new AbortController();
    request(matchPath + '/summaries?cycle=' + currentCycle, { signal: controller.signal })
      .then(data => setStoredSummary(data.summaries?.at(-1) ?? data.summary ?? null))
      .catch(() => {});
    return () => controller.abort();
  }, [currentCycle]);

  useEffect(() => {
    if (!catchup) {
      setCatchupResult(null);
      return;
    }
    const controller = new AbortController();
    setCatchupResult(null);
    request(matchPath + '/catchup?since=' + (catchup.from - 1) + '&to=' + catchup.to, { token, signal: controller.signal })
      .then(setCatchupResult)
      .catch(() => {});
    return () => controller.abort();
  }, [catchup, token]);

  function saveAuth(value) {
    setAuth(value);
    if (!value) setSavedReceipts(null);
    writeStorage(accountKey, value);
  }

  async function toggleNotifications() {
    if (notifyBusy) return;
    if (!auth) {
      setAuthOpen(true);
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setNotifyStatus('Wicket notifications are unavailable in this browser.');
      return;
    }
    setNotifyBusy(true);
    setNotifyStatus('');
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error('Open the production build to activate notifications.');
      const current = await registration.pushManager.getSubscription();
      if (current) {
        await request(matchPath + '/push', { method: 'DELETE', token, body: current.toJSON() });
        await current.unsubscribe();
        setNotifyStatus('Wicket notifications are off.');
        return;
      }

      const grant = await Notification.requestPermission();
      if (grant !== 'granted') throw new Error('Allow notifications in your browser to get wicket alerts.');
      const { publicKey } = await request(matchPath + '/push/key', { token });
      if (!publicKey) throw new Error('Wicket notifications are unavailable on this server.');
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationKey(publicKey),
      });
      try {
        await request(matchPath + '/push', { token, body: subscription.toJSON() });
      } catch (error) {
        await subscription.unsubscribe();
        throw error;
      }
      setNotifyStatus('Wicket notifications are on. Select the bell again to turn them off.');
    } catch (error) {
      setNotifyStatus(error.message);
    } finally {
      setNotifyBusy(false);
    }
  }

  const state = match?.state;
  const shownMatch = frozen ? { state: frozen.state, lastSeq: frozen.seq } : match;
  const connectionLabel = { connecting: 'Connecting', live: 'Connected', reconnecting: 'Reconnecting', stale: 'Feed delayed', offline: 'Offline' }[status];
  const predictionProps = { auth, onAuth: () => setAuthOpen(true), state, receipts, refreshReceipts, replay: Boolean(frozen) };

  return <>
    <a className="skip-link" href="#main-content">Skip to match content</a>
    <header className="site-header"><div className="frame header-content">
      <a className="brand" href="#live" aria-label="Krikbuzz Live home">
        <img className="brand-mark" src="/krikbuzz-cricket.svg" width="36" height="36" alt="" />
        <span>Krikbuzz <span className="brand-live">Live</span></span>
      </a>
      <div className="header-actions">
        <span className={'connection-text ' + status} aria-live="polite"><i />{connectionLabel}</span>
        <InstallApp />
        {auth
          ? <button className="secondary-button sign-in-button" type="button" aria-label="Sign out" title={auth.user?.name ?? 'Sign out'} onClick={() => saveAuth(null)}><LogOut size={16} /><span>Sign out</span></button>
          : <button className="secondary-button sign-in-button" type="button" onClick={() => setAuthOpen(true)}><LogIn size={16} /><span>Sign in</span></button>}
      </div>
    </div></header>
    <main className="frame main-content" id="main-content" tabIndex="-1" ref={mainContent} onBlur={event => event.currentTarget.classList.remove('pointer-return')}>
      <div className="breadcrumbs"><span>Cricket</span><ChevronRight size={13} /><strong>Match centre</strong></div>
      {status === 'offline' && <div className="app-alert" role="status"><WifiOff size={18} /><span>{match ? 'Offline · showing your saved scorecard.' : 'Offline · no scorecard has been saved on this device.'}</span></div>}
      {status === 'stale' && <div className="app-alert" role="status"><Radio size={18} /><span>The live feed is delayed. Your scorecard will update when deliveries resume.</span></div>}
      {status === 'reconnecting' && <div className="app-alert" role="status"><Radio size={18} /><span>Reconnecting to the live match. Missed deliveries will replay in order.</span></div>}
      {frozen && <div className="app-alert" role="status" tabIndex={-1} ref={snapshotNotice}><Clock3 size={18} /><span>Viewing delivery #{frozen.seq}.</span><button className="text-button" type="button" onClick={returnToLive}>Return to live <ArrowRight size={15} /></button></div>}
      <MatchHero match={shownMatch} status={status} frozen={frozen} onNotify={toggleNotifications} />
      {tab === 'live' && <LivePlayers state={shownMatch?.state} />}
      {(notifyStatus || notifyBusy) && <div className="app-alert" role="status"><Bell size={16} /><span>{notifyBusy ? 'Updating wicket notifications…' : notifyStatus}</span><button className="icon-button dismissed-alert" type="button" aria-label="Dismiss notification status" onClick={() => setNotifyStatus('')}><X size={16} /></button></div>}
      {catchup && <div className="app-alert catchup" role="status"><Sparkles size={18} /><div><strong>Match catch-up</strong><p>{catchup.count} missed {catchup.count === 1 ? 'delivery' : 'deliveries'} replayed, #{catchup.from}–#{catchup.to}. {catchupResult?.answer}</p></div><button className="icon-button dismissed-alert" type="button" aria-label="Dismiss catch-up" onClick={() => setCatchup(null)}><X size={16} /></button></div>}
      <nav className="match-nav" aria-label="Match centre sections">
        {navigation.map(({ key, label, icon: Icon }) => <a key={key} href={'#' + key} aria-current={tab === key ? 'page' : undefined}><Icon size={18} /><span>{label}</span></a>)}
      </nav>
      <div className="match-layout">
        <div className="main-column">
          {tab === 'live' && <Feed balls={frozen ? [frozen] : balls} status={frozen ? 'replay' : status} summary={frozen ? null : summary?.cycle === currentCycle ? summary : storedSummary?.cycle === currentCycle ? storedSummary : null} />}
          {tab === 'scorecard' && <Scorecard state={shownMatch?.state} />}
          {tab === 'info' && <MatchInfo state={shownMatch?.state} />}
          {tab === 'ask' && <AskCard auth={auth} onOpenEvidence={seq => openSnapshot(seq, true)} />}
          {tab === 'predictions' && <PredictionCard key={auth?.user?.id ?? 'anon'} {...predictionProps} expanded />}
          {tab === 'leaderboard' && <Leaderboard rows={leaderboard} error={leaderboardError} />}
          {tab === 'chat' && <Chat auth={auth} onAuth={() => setAuthOpen(true)} messages={messages} refresh={refreshChat} online={status === 'live'} />}
          {tab === 'tools' && <div className="tools-stack">
            <MatchHistory match={match} frozen={frozen} openSnapshot={openSnapshot} />
            <details className="history-diagnostics"><summary>Connection diagnostics</summary>
              <ConnectionHealth match={match} metrics={metrics} status={status} />
            </details>
          </div>}
        </div>
        <aside className="side-column" aria-label="Fan activities">
          {tab !== 'predictions' && <PredictionCard key={auth?.user?.id ?? 'anon'} {...predictionProps} />}
          {tab !== 'ask' && <AskCard auth={auth} onOpenEvidence={seq => openSnapshot(seq, true)} />}
          <section className="panel shortcuts" aria-label="Match shortcuts">
            <a href="#tools"><span><History size={19} />Match Time Machine</span><ChevronRight size={16} /></a>
            <a href="#scorecard"><span><ListOrdered size={19} />Full scorecard</span><ChevronRight size={16} /></a>
          </section>
        </aside>
      </div>
    </main>
    <footer className="frame site-footer"><span>Krikbuzz Live</span><span>Unofficial cricket simulation · Fictional player lineups</span></footer>
    <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} onSuccess={saveAuth} />
  </>;
}

createRoot(document.getElementById('root')).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // A blocked worker leaves live, online functionality intact.
  });
}
