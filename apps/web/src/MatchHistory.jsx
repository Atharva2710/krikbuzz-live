import React, { useEffect, useState } from 'react';
import { History, Info } from 'lucide-react';
import { ballMark, ballNotation, inningsName, matchPath, request } from './api.js';
import { Notice, Scorecard, TeamBadge } from './components.jsx';
import { PlayerPortrait } from './LivePlayers.jsx';

const historyPath = matchPath + '/history';

function useHistory(path, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    request(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: error.message });
    });
    return () => controller.abort();
  }, [path, revision]);
  return result?.path === path ? result : {};
}

function dateLabel(date) {
  return date ? new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Start time unavailable';
}

function matchLabel(match) {
  const teams = match.teams.map(team => team.short ?? team.name).join(' vs ');
  return [`Match ${match.cycle}`, teams, match.status === 'completed' ? 'Completed' : 'In progress', dateLabel(match.startedAt)].join(' · ');
}

export function MatchHistory({ match, frozen, openSnapshot }) {
  const initial = useHistory(historyPath, match?.state?.cycle);
  const [older, setOlder] = useState([]);
  const [firstPage, setFirstPage] = useState(null);
  const [next, setNext] = useState(undefined);
  const [paging, setPaging] = useState(false);
  const [selection, setSelection] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deliveryPage, setDeliveryPage] = useState(null);

  useEffect(() => {
    if (frozen) setSelection({ cycle: frozen.cycle, innings: frozen.innings, over: frozen.over, seq: frozen.seq });
  }, [frozen]);

  const cycles = [...new Map([...((firstPage ?? initial.data)?.cycles ?? []), ...older].map(cycle => [cycle.cycle, cycle])).values()];
  const cycle = selection.cycle ?? frozen?.cycle ?? cycles[0]?.cycle;
  const liveRevision = cycle === match?.state?.cycle ? (match?.lastSeq ?? 0) : 0;
  const detail = useHistory(cycle ? historyPath + '/' + cycle : null, liveRevision);
  const innings = selection.innings ?? detail.data?.innings[0]?.innings;
  const overs = detail.data?.innings.find(item => item.innings === innings)?.overs ?? [];
  const over = selection.over ?? overs[0]?.over;
  const overData = overs.find(item => item.over === over);
  const deliveryPath = over ? `${historyPath}/${cycle}/innings/${innings}/overs/${over}` : null;
  const timeline = useHistory(deliveryPath, overData?.lastSeq);
  const extraPage = deliveryPage?.path === deliveryPath ? deliveryPage : null;
  const deliveries = [...(timeline.data?.deliveries ?? []), ...(extraPage?.items ?? [])];
  const chosen = selection.seq ?? deliveries[0]?.seq;
  const selectedOption = chosen && !deliveries.some(ball => ball.seq === chosen) && frozen?.seq === chosen ? frozen : null;
  const nextCycle = next === undefined ? (firstPage ?? initial.data)?.nextBefore : next;
  const nextDelivery = extraPage ? extraPage.next : timeline.data?.nextAfter;

  async function loadMore(path, cursor, append) {
    if (paging) return;
    setPaging(true);
    setError('');
    try {
      append(await request(path + '?' + cursor));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPaging(false);
    }
  }

  async function move(seq) {
    if (!seq || busy) return;
    setBusy(true);
    setError('');
    try {
      await openSnapshot(seq);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function select(value) {
    setError('');
    setSelection(value);
  }

  return <section className="panel history-panel" aria-labelledby="history-heading">
    <div className="section-title"><span className="tile-icon"><History size={20} /></span><h2 id="history-heading">Match Time Machine</h2></div>
    <form onSubmit={event => { event.preventDefault(); move(chosen); }}>
      <div className="history-fields">
        <label>Match<select value={cycle ?? ''} disabled={busy || !cycle}
          onChange={event => select({ cycle: Number(event.target.value) })}>
          {!cycle && <option value="">{initial.error ? 'History unavailable' : initial.data ? 'No matches yet' : 'Loading matches…'}</option>}
          {cycle && !cycles.some(item => item.cycle === cycle) && <option value={cycle}>{detail.data ? matchLabel(detail.data.match) : 'Match ' + cycle}</option>}
          {cycles.map(item => <option key={item.cycle} value={item.cycle}>{matchLabel(item)}</option>)}
        </select></label>
        <label>Innings<select value={innings ?? ''} disabled={busy || !detail.data}
          onChange={event => select({ cycle, innings: Number(event.target.value) })}>
          {!innings && <option value="">Select an innings</option>}
          {detail.data?.innings.map(item => <option key={item.innings} value={item.innings}>{inningsName(item.innings)}</option>)}
        </select></label>
        <label>Over<select value={over ?? ''} disabled={busy || !overs.length}
          onChange={event => select({ cycle, innings, over: Number(event.target.value) })}>
          {!over && <option value="">Select an over</option>}
          {overs.map(item => <option key={item.over} value={item.over}>Over {item.over}</option>)}
        </select></label>
        <label>Ball<select value={chosen ?? ''} disabled={busy || !deliveries.length}
          onChange={event => select({ cycle, innings, over, seq: Number(event.target.value) })}>
          {!chosen && <option value="">Select a ball</option>}
          {selectedOption && <option value={selectedOption.seq}>{ballNotation(selectedOption)} · {ballMark(selectedOption)}</option>}
          {deliveries.map((ball, index) => <option key={ball.seq} value={ball.seq}>
            {ballNotation({ ...ball, innings, over })} · {ballMark(ball)} · delivery {index + 1} of over
          </option>)}
        </select></label>
      </div>
      <div className="question-chips">
        <button className="primary-button" disabled={busy || !chosen}>Open snapshot</button>
        {overData?.overEnded && <button type="button" className="question-chip" disabled={busy} onClick={() => move(overData.lastSeq)}>End of over</button>}
        {overData?.inningsEnded && !overData.overEnded && <button type="button" className="question-chip" disabled={busy} onClick={() => move(overData.lastSeq)}>Innings end</button>}
        {nextCycle && <button type="button" className="text-button" disabled={paging} onClick={() => {
          setFirstPage(previous => previous ?? initial.data);
          loadMore(historyPath, 'before=' + nextCycle, data => {
            setOlder(previous => [...previous, ...data.cycles]);
            setNext(data.nextBefore);
          });
        }}>Load older matches</button>}
        {nextDelivery && <button type="button" className="text-button" disabled={paging} onClick={() => loadMore(deliveryPath, 'after=' + nextDelivery, data => {
          setDeliveryPage({ path: deliveryPath, items: [...(extraPage?.items ?? []), ...data.deliveries], next: data.nextAfter });
        })}>More deliveries</button>}
      </div>
    </form>
    {(error || initial.error || detail.error || timeline.error) && <Notice error>{error || initial.error || detail.error || timeline.error}</Notice>}
    {initial.data && !cycle && <Notice>Match history appears after the first delivery.</Notice>}
    {frozen && <>
      <div className="question-chips" role="group" aria-label="Historical delivery navigation">
        <button type="button" className="question-chip" disabled={busy || frozen.seq <= 1} onClick={() => move(frozen.seq - 1)}>Previous delivery</button>
        <button type="button" className="question-chip" disabled={busy || frozen.seq >= match?.lastSeq} onClick={() => move(frozen.seq + 1)}>Next delivery</button>
      </div>
      <Scorecard state={frozen.state} />
    </>}
  </section>;
}

export function MatchInfo({ state }) {
  const detail = useHistory(state?.cycle ? historyPath + '/' + state.cycle : null);
  const info = detail.data?.matchInfo;
  const summary = detail.data?.match;
  const teams = info?.teams ?? state?.teams ?? [];
  return <section className="panel" aria-labelledby="match-info-heading">
    <div className="section-title"><span className="tile-icon"><Info size={20} /></span><div><h2 id="match-info-heading">Match Info</h2><p className="muted">Simulated cricket</p></div></div>
    {!teams.length ? <Notice>Match details will appear when play starts.</Notice> : <>
      <dl className="metrics">
        <div><dt>Match</dt><dd>{state.cycle}</dd></div>
        <div><dt>Teams</dt><dd>{teams.map(team => team.name).join(' vs ')}</dd></div>
        <div><dt>Format</dt><dd>{info?.oversPerInnings ?? state.oversLimit} overs per innings</dd></div>
        <div><dt>Status</dt><dd>{state.result ?? (state.scorecards?.length ? 'In progress' : 'Waiting for recorded delivery')}</dd></div>
        <div><dt>First delivery</dt><dd>{summary?.startedAt ? <time dateTime={summary.startedAt}>{dateLabel(summary.startedAt)}</time> : 'Unrecorded'}</dd></div>
        <div><dt>Venue</dt><dd>{info?.venue ?? 'Unrecorded'}</dd></div>
        <div><dt>Toss</dt><dd>{info?.toss ?? 'Unrecorded'}</dd></div>
      </dl>
      <h3>Playing XI</h3>
      <div className="playing-elevens">
        {teams.map((team, index) => <section key={team.short ?? index} aria-label={team.name + ' playing XI'}>
          <h4><TeamBadge short={team.short} side={index} /> {team.name}</h4>
          {team.players?.length ? <ul>{team.players.map((name, player) =>
            <li key={name}><PlayerPortrait team={index} index={player} name={name} />{name}</li>)}</ul> : <Notice>Lineup unavailable.</Notice>}
        </section>)}
      </div>
    </>}
  </section>;
}
