import React from 'react';
import { overs } from './api.js';

export function PlayerPortrait({ team, index, name }) {
  const tile = index + team * 12;
  return <span className="player-portrait" aria-hidden="true" style={{
    backgroundPosition: `${tile % 4 * 100 / 3}% ${Math.floor(tile / 4) * 20}%`,
  }}>{index < 0 ? name.slice(0, 1) : null}</span>;
}

export function LivePlayers({ state }) {
  const index = (state?.innings ?? 1) - 1;
  const card = state?.scorecards?.[index];
  if (!card || state.result || state.nextOver?.innings !== state.innings && state.firstBallPending) return null;
  const batting = state.teams[index];
  const fielding = state.teams[1 - index];
  const overIndex = Math.floor(card.legal / 6);
  const bowlerName = fielding.players[fielding.players.length - 1 - overIndex % 5];
  const bowler = card.bowling?.[overIndex];
  const wicket = card.lastWicket;
  const partnershipKnown = card.wickets === 0 || Boolean(wicket);
  return <section className="live-players panel" aria-labelledby="live-players-title">
    <div className="players-header">
      <h2 id="live-players-title">Live players</h2>
      {partnershipKnown && <span>Partnership <strong>{card.runs - (wicket?.runs ?? 0)} runs</strong> · {card.legal - (wicket?.legal ?? 0)} balls</span>}
    </div>
    <div className="player-grid">
      {[['Striker', card.strikerIndex], ['Non-striker', card.nonStrikerIndex]].map(([role, batterIndex]) => {
        const batter = card.batters[batterIndex];
        if (!batter || batter.out) return null;
        const strikeRate = batter.balls ? (100 * batter.runs / batter.balls).toFixed(1) : '—';
        return <article className="player-card" key={role}>
          <PlayerPortrait team={index} index={batting.players.indexOf(batter.name)} name={batter.name} />
          <div><span className="player-role">{role}</span><h3>{batter.name}</h3>
            <p><strong>{batter.runs}</strong> <span>({batter.balls} balls)</span></p>
            <p className="player-detail">SR {strikeRate} · {batter.fours} fours · {batter.sixes} sixes</p>
          </div>
        </article>;
      })}
      <article className="player-card">
        <PlayerPortrait team={1 - index} index={fielding.players.indexOf(bowlerName)} name={bowlerName} />
        <div><span className="player-role">{bowler ? 'Bowler' : 'Next bowler'}</span><h3>{bowlerName}</h3>
          <p><strong>{bowler?.wickets ?? 0}/{bowler?.runs ?? 0}</strong> <span>({overs(bowler?.legal ?? 0)} overs)</span></p>
          <p className="player-detail">Economy {bowler?.legal ? (6 * bowler.runs / bowler.legal).toFixed(2) : '—'}</p>
        </div>
      </article>
    </div>
    {wicket && <p className="last-wicket">Last wicket <strong>{wicket.name}</strong> · {wicket.runs}/{wicket.wickets} ({overs(wicket.legal)} overs)</p>}
  </section>;
}
