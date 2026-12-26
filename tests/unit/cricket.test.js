import { expect, test } from 'vitest'
import { applyDelivery, initialState, predictionPoints } from '../../apps/api/cricket.js'

test('illegal opening delivery locks the over without counting a ball, and a free hit survives a wide', () => {
  const noBall = applyDelivery(initialState(), { extra: 'no-ball', extraRuns: 1 })
  expect(noBall).toMatchObject({ firstInOver: true, legal: false, innings: 1, over: 1 })
  const wide = applyDelivery(noBall.state, { extra: 'wide', extraRuns: 1 })
  expect(wide.state.freeHit).toBe(true)
  const freeHit = applyDelivery(wide.state, { wicket: true })
  expect(freeHit.wicket).toBe(false)
  expect(freeHit.state.scorecards[0]).toMatchObject({ runs: 2, extras: 2, legal: 1 })
})
test('odd runs rotate strike, with a second change at the over boundary', () => {
  let state = initialState()
  const single = applyDelivery(state, { batRuns: 1 })
  expect(applyDelivery(single.state, { batRuns: 0 }).striker).not.toBe(single.striker)
  for (let index = 0; index < 5; index++) state = applyDelivery(state, { batRuns: 0 }).state
  const boundary = applyDelivery(state, { batRuns: 1 })
  expect(boundary).toMatchObject({ overEnded: true, settledRuns: 1 })
  expect(applyDelivery(boundary.state, { batRuns: 0 }).striker).toBe(boundary.striker)
})
test('the chase can end on an illegal ball and settles the partial over before the next cycle', () => {
  let state = initialState()
  for (let index = 0; index < 30; index++) state = applyDelivery(state, { batRuns: 0 }).state
  expect(state.target).toBe(1)
  const chase = applyDelivery(state, { extra: 'wide', extraRuns: 1 })
  expect(chase).toMatchObject({ innings: 2, over: 1, inningsEnded: true, settledRuns: 1, legal: false })
  expect(chase.state.result).toMatch(/won by 10 wickets/)
  expect(applyDelivery(chase.state, { batRuns: 1 })).toMatchObject({ cycle: 2, innings: 1, over: 1 })
})
test('scores exact, adjacent and distant prediction buckets at boundaries', () => {
  expect([predictionPoints('0-5', 5), predictionPoints('0-5', 6), predictionPoints('0-5', 11)])
    .toEqual([10, 3, 0])
  expect(predictionPoints('6-10', 10)).toBe(10)
})

test('the next over is available throughout the current over and locks on an opening wide', () => {
  let state = applyDelivery(initialState(), { batRuns: 0 }).state
  expect(state.nextOver).toMatchObject({ innings: 1, over: 2 })
  for (let count = 0; count < 5; count++) state = applyDelivery(state, { batRuns: 0 }).state
  const openingWide = applyDelivery(state, { extra: 'wide', extraRuns: 1 })
  expect(openingWide).toMatchObject({ over: 2, firstInOver: true, legal: false })
  expect(openingWide.state.nextOver.over).toBe(3)
})

test('byes and leg-byes count as legal team extras and leave batter and bowler run totals unchanged', () => {
  const bye = applyDelivery(initialState(), { extra: 'bye', extraRuns: 1 })
  const legBye = applyDelivery(bye.state, { extra: 'leg-bye', extraRuns: 1 })
  expect(bye.legal && legBye.legal).toBe(true)
  expect(legBye.striker).not.toBe(bye.striker)
  expect(legBye.state.scorecards[0]).toMatchObject({ runs: 2, extras: 2, legal: 2, runRate: 6, overs: '0.2' })
  expect(legBye.state.scorecards[0].batters.map(batter => [batter.runs, batter.balls])).toEqual([[0, 1], [0, 1]])
  expect(legBye.state.scorecards[0].bowling[0]).toMatchObject({ runs: 0, legal: 2 })
})

test('ten wickets complete each innings and a level chase ends in a tie', () => {
  let state = initialState()
  let delivery
  for (let index = 0; index < 20; index++) {
    delivery = applyDelivery(state, { wicket: true, batRuns: 0 })
    if (index === 9) expect(delivery).toMatchObject({ inningsEnded: true, state: { target: 1 } })
    state = delivery.state
  }
  expect(delivery).toMatchObject({ inningsEnded: true, state: { result: 'Match tied' } })
  expect(state.scorecards.map(({ runs, wickets, legal }) => [runs, wickets, legal])).toEqual([[0, 10, 10], [0, 10, 10]])
  expect(applyDelivery(state, { batRuns: 0 })).toMatchObject({ cycle: 2, innings: 1, over: 1 })
})

test('scores every prediction bucket against each actual over bucket', () => {
  expect(['0-5', '6-10', '11+'].map(guess => [5, 10, 11].map(runs => predictionPoints(guess, runs))))
    .toEqual([[10, 3, 0], [3, 10, 3], [0, 3, 10]])
})

test('tracks wicket and partnership baselines through extras, strike rotation and over changes', () => {
  const single = applyDelivery(initialState(), { batRuns: 1 })
  const wide = applyDelivery(single.state, { extra: 'wide', extraRuns: 1 })
  const wicket = applyDelivery(wide.state, { wicket: true })
  expect([single.ballInOver, wide.ballInOver, wicket.ballInOver]).toEqual([1, 2, 2])
  expect(wicket.striker).toBe(wide.striker)
  expect(wicket.state.scorecards[0].lastWicket).toEqual({
    name: wicket.striker, runs: 2, wickets: 1, legal: 2,
  })
  let state = applyDelivery(wicket.state, { batRuns: 4 }).state
  for (let i = 0; i < 3; i++) state = applyDelivery(state, { batRuns: 0 }).state
  const next = applyDelivery(state, { extra: 'leg-bye', extraRuns: 1 })
  const card = next.state.scorecards[0]
  expect(next).toMatchObject({ over: 2, ballInOver: 1, firstInOver: true, legal: true })
  expect([card.runs - card.lastWicket.runs, card.legal - card.lastWicket.legal]).toEqual([5, 5])
  expect(card.bowling.map(({ legal, runs, wickets }) => [legal, runs, wickets])).toEqual([[6, 6, 1], [1, 0, 0]])
})
