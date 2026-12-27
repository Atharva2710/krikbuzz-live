const TEAMS = [
  {
    name: 'Mumbai Indians', short: 'MI',
    players: ['Aarav More', 'Kunal Naik', 'Rohan Desai', 'Sahil Rao', 'Vihaan Shah',
      'Dev Patil', 'Om Kulkarni', 'Kabir Joshi', 'Nikhil Pawar', 'Arjun Jadhav', 'Ishaan Bhat'],
  },
  {
    name: 'Royal Challengers Bengaluru', short: 'RCB',
    players: ['Aditya Rathore', 'Reyansh Singh', 'Dhruv Mehta', 'Yash Sharma', 'Aman Saini',
      'Rudra Yadav', 'Manav Chauhan', 'Neel Vyas', 'Viraj Solanki', 'Parth Jain', 'Samir Khan'],
  },
]
const OVERS_LIMIT = 5
const BUCKETS = ['0-5', '6-10', '11+']

export function initialState(cycle = 1) {
  return {
    cycle, innings: 1, teams: TEAMS, scorecards: [], oversLimit: OVERS_LIMIT,
    target: null, result: null, nextOver: { cycle, innings: 1, over: 1 }, firstBallPending: true,
    freeHit: false,
  }
}

function batterCard(name) {
  return { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false }
}

function emptyCard(players) {
  return {
    runs: 0, wickets: 0, legal: 0, extras: 0, overs: '0.0', runRate: 0, overRuns: 0,
    strikerIndex: 0, nonStrikerIndex: 1, batters: players.slice(0, 2).map(batterCard), bowling: [], lastWicket: null,
  }
}

export function randomOutcome(random = Math.random) {
  const roll = random()
  if (roll < 0.024) return { extra: 'wide', batRuns: 0, extraRuns: 1 }
  if (roll < 0.038) return { extra: 'no-ball', batRuns: 0, extraRuns: 1 }
  if (roll < 0.05) return { extra: 'bye', batRuns: 0, extraRuns: 1 }
  if (roll < 0.06) return { extra: 'leg-bye', batRuns: 0, extraRuns: 1 }
  if (roll < 0.11) return { wicket: true, batRuns: 0 }
  if (roll < 0.36) return { batRuns: 0 }
  if (roll < 0.69) return { batRuns: 1 }
  if (roll < 0.79) return { batRuns: 2 }
  if (roll < 0.81) return { batRuns: 3 }
  if (roll < 0.94) return { batRuns: 4 }
  return { batRuns: 6 }
}

export function applyDelivery(previous, outcome) {
  const state = previous.result ? initialState(previous.cycle + 1) : structuredClone(previous)
  const firstInOver = state.firstBallPending ?? Boolean(state.nextOver)
  if (firstInOver) state.innings = state.nextOver.innings
  const { cycle, innings } = state
  const batting = state.teams[innings - 1]
  const fielding = state.teams[2 - innings]
  const score = state.scorecards[innings - 1] ??= emptyCard(batting.players)
  const over = Math.floor(score.legal / 6) + 1
  const bowler = fielding.players[fielding.players.length - 1 - ((over - 1) % 5)]
  const striker = batting.players[score.strikerIndex]
  const nonStriker = batting.players[score.nonStrikerIndex]
  const batter = score.batters[score.strikerIndex]

  const { extra = null, extraRuns = 0, batRuns = 0 } = outcome
  const legal = extra !== 'wide' && extra !== 'no-ball'
  const wicket = Boolean(outcome.wicket && legal && !state.freeHit)
  const runs = batRuns + extraRuns
  score.runs += runs
  score.overRuns += runs
  score.extras += extraRuns
  score.legal += Number(legal)
  batter.runs += batRuns
  batter.balls += Number(extra !== 'wide')
  batter.fours += Number(batRuns === 4)
  batter.sixes += Number(batRuns === 6)
  const bowlerCard = score.bowling[over - 1] ??= { name: bowler, legal: 0, runs: 0, wickets: 0 }
  bowlerCard.legal += Number(legal)
  bowlerCard.runs += extra === 'bye' || extra === 'leg-bye' ? 0 : runs
  if (wicket) {
    score.wickets++
    score.lastWicket = { name: striker, runs: score.runs, wickets: score.wickets, legal: score.legal };
    batter.out = true
    bowlerCard.wickets++
    score.strikerIndex = score.wickets + 1
    const incoming = batting.players[score.strikerIndex]
    if (incoming) score.batters.push(batterCard(incoming))
  }
  const runningRuns = runs - Number(!legal)
  const overEnded = legal && score.legal % 6 === 0
  if ((runningRuns % 2 !== 0) !== overEnded) {
    [score.strikerIndex, score.nonStrikerIndex] = [score.nonStrikerIndex, score.strikerIndex]
  }
  score.overs = `${Math.floor(score.legal / 6)}.${score.legal % 6}`
  score.runRate = score.legal ? Math.round(score.runs * 600 / score.legal) / 100 : 0
  state.freeHit = extra === 'no-ball' || (!legal && state.freeHit)
  const chased = innings === 2 && score.runs >= state.target
  const inningsEnded = chased || score.wickets === batting.players.length - 1 || score.legal === state.oversLimit * 6
  const nextInnings = innings === 1 ? { cycle, innings: 2, over: 1 } : { cycle: cycle + 1, innings: 1, over: 1 }
  state.nextOver = over < state.oversLimit ? { cycle, innings, over: over + 1 } : nextInnings
  state.firstBallPending = overEnded || inningsEnded
  if (inningsEnded) {
    state.freeHit = false
    if (innings === 1) {
      state.target = score.runs + 1
      state.nextOver = nextInnings
    } else {
      const margin = state.scorecards[0].runs - score.runs
      state.result = chased
        ? `${batting.name} won by ${batting.players.length - 1 - score.wickets} wickets`
        : margin ? `${fielding.name} won by ${margin} runs` : 'Match tied'
      state.nextOver = nextInnings
    }
  }
  const settledRuns = overEnded || inningsEnded ? score.overRuns : null
  if (settledRuns !== null) score.overRuns = 0
  const label = wicket ? 'W' : extra === 'wide' ? 'Wd' : extra === 'no-ball' ? 'Nb'
    : extra === 'bye' ? 'B' : extra === 'leg-bye' ? 'Lb' : String(runs)
  return {
    cycle, innings, over, legal, ballInOver: legal ? (score.legal - 1) % 6 + 1 : score.legal % 6 + 1, runs, batRuns, extra, extraRuns, wicket, striker, nonStriker, bowler,
    label, state, firstInOver, overEnded, inningsEnded, settledRuns,
  }
}

export function bucketFor(runs) {
  if (runs <= 5) return BUCKETS[0]
  return runs <= 10 ? BUCKETS[1] : BUCKETS[2]
}

export function predictionPoints(guess, runs) {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketFor(runs)))
  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}
