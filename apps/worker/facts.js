export function overNotation(legal) {
  return `${Math.floor(legal / 6)}.${legal % 6}`;
}

export function plural(count, unit) {
  const suffix = unit === 'six' ? 'es' : 's';
  return `${count} ${unit}${count === 1 ? '' : suffix}`;
}

export function nameOf(value) {
  return typeof value === 'string' ? value : value?.name;
}

export function outcomeOf(ball) {
  if (ball.wicket) return 'wicket';
  if (!ball.legal) return 'extra';
  if (ball.batRuns === 6) return 'six';
  if (ball.batRuns === 4) return 'four';
  return ball.runs ? 'runs' : 'dot';
}

export const reactions = {
  wicket: ['A breakthrough!', 'A wicket falls.', 'The fielding side strikes.'],
  extra: ['An extra goes on the board.', 'The batting side picks up an extra.', 'The delivery has to be bowled again.'],
  six: ['Six!', 'That is worth six.', 'A maximum!'],
  four: ['Four runs!', 'A boundary.', 'That is worth four.'],
  runs: ['The score moves on.', 'More runs on the board.', 'The batting side adds to the total.'],
  dot: ['A dot ball.', 'No run.', 'The score stays put.'],
};

export function deliveryFact(ball) {
  const striker = nameOf(ball.striker);
  const bowler = nameOf(ball.bowler);
  const score = plural(ball.runs, 'run');
  const contest = striker && bowler ? `${bowler} to ${striker}` : 'This delivery';
  return `${contest} — ${ball.wicket ? `wicket, ${score}` : score}${ball.legal ? '' : ', illegal delivery'}.`;
}

export function metricCandidates({ totals, bestOver, lastSeq }) {
  const first = totals.firstSeq;
  const range = first === lastSeq ? `#${lastSeq}` : `#${first}–#${lastSeq}`;
  const cards = [
    `${totals.runs}/${totals.wickets} after ${overNotation(totals.legal)} overs (${range}).`,
    `${plural(totals.fours, 'four')} and ${plural(totals.sixes, 'six')} (${range}).`,
    `${plural(totals.extras, 'extra')} across the innings (${range}).`,
  ];
  if (totals.legal) cards.push(`${(totals.runs * 6 / totals.legal).toFixed(2)} runs per over (${range}).`);
  if (bestOver) cards.push(`The highest-scoring over was over ${bestOver.over} with ${plural(bestOver.runs, 'run')} (#${bestOver.firstSeq}–#${bestOver.lastSeq}).`);
  return cards;
}

export const tallySQL = `
  SELECT count(*)::int AS deliveries, min(seq) AS "firstSeq", max(seq) AS "lastSeq",
    coalesce(sum((data->>'runs')::int), 0)::int AS runs,
    count(*) FILTER (WHERE data->>'wicket' IS NOT NULL AND data->>'wicket' <> 'false')::int AS wickets,
    count(*) FILTER (WHERE data->>'legal' = 'true')::int AS legal,
    count(*) FILTER (WHERE data->>'batRuns' = '4')::int AS fours,
    count(*) FILTER (WHERE data->>'batRuns' = '6')::int AS sixes,
    coalesce(sum((data->>'runs')::int - coalesce((data->>'batRuns')::int, 0)), 0)::int AS extras
  FROM balls
`;

export function selectCommentary(ball, choice) {
  const choices = reactions[outcomeOf(ball)];
  if (!Number.isInteger(choice) || !Object.hasOwn(choices, choice)) return null;
  const card = ball.state?.scorecards?.[ball.innings - 1];
  const score = card ? ` ${card.runs}/${card.wickets} after ${card.overs} overs.` : '';
  const ballsLeft = card && ball.state.oversLimit * 6 - card.legal;
  const runsNeeded = card && ball.state.target - card.runs;
  const chase = ball.innings === 2 && !ball.inningsEnded && ballsLeft > 0 && runsNeeded > 0
    ? ` ${runsNeeded} needed from ${ballsLeft} legal balls.` : '';
  const partnership = card && (card.wickets === 0 || card.lastWicket)
    ? card.runs - (card.lastWicket?.runs ?? 0) : 0;
  const stand = !chase && !ball.wicket && ball.overEnded && partnership >= 10
    ? ` This stand has added ${partnership} runs.` : '';
  return `${choices[choice]} ${deliveryFact(ball)}${score}${chase}${stand}`;
}
