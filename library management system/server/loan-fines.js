const finePerOverdueDay = 2
const millisecondsPerDay = 24 * 60 * 60 * 1000

function calculateOverdueFine(dueDate, today) {
  const overdueDays = Math.max(0, Math.floor(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / millisecondsPerDay,
  ))
  return overdueDays * finePerOverdueDay
}

export { calculateOverdueFine, finePerOverdueDay }
