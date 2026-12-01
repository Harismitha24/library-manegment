import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateOverdueFine, finePerOverdueDay } from './loan-fines.js'

test('calculates Rs. 2 per completed day after the due date', () => {
  assert.equal(finePerOverdueDay, 2)
  assert.equal(calculateOverdueFine('2025-02-02', '2025-02-02'), 0)
  assert.equal(calculateOverdueFine('2025-02-02', '2025-02-03'), 2)
  assert.equal(calculateOverdueFine('2025-02-02', '2025-02-05'), 6)
})
