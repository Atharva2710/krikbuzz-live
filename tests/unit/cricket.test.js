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
