import { calculateOverdueFine, finePerOverdueDay } from './loan-fines.js'

const defaultIntervalMs = 15 * 60 * 1000

function createOverdueReminderScheduler({ database, emailService, logger = console, now = () => new Date() }) {
  let interval
  let running = false

  async function sendReminder({ loan, key, event, isStillEligible, fineAmount = null }) {
    database.exec('BEGIN IMMEDIATE')
    let claimed = false
    try {
      if (isStillEligible()) {
        claimed = database.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, 'pending').changes === 1
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    if (!claimed) return false

    try {
      const sent = await emailService.send({
        to: loan.studentEmail,
        name: loan.studentName,
        event,
        filename: loan.bookTitle,
        dueDate: loan.dueDate,
        ...(fineAmount === null ? {} : { fineAmount }),
      })
      if (sent) {
        database.prepare('UPDATE settings SET value = ? WHERE key = ?').run('sent', key)
        return true
      }
      database.prepare('DELETE FROM settings WHERE key = ? AND value = ?').run(key, 'pending')
    } catch (error) {
      logger.error('LibraAI loan reminder email failed.', {
        loanId: loan.loanId,
        event,
        error: error.message ?? String(error),
      })
      database.prepare('DELETE FROM settings WHERE key = ? AND value = ?').run(key, 'pending')
    }
    return false
  }

  async function checkNow() {
    if (running) return
    running = true
    try {
      const today = now().toISOString().slice(0, 10)
      const twoDaysFromNow = new Date(`${today}T00:00:00.000Z`)
      twoDaysFromNow.setUTCDate(twoDaysFromNow.getUTCDate() + 2)
      const reminderEvents = {
        0: 'loan-due-today',
        1: 'loan-due-tomorrow',
        2: 'loan-due-in-two-days',
      }
      const dueSoonLoans = database.prepare(`SELECT br.id AS loanId, br.due_date AS dueDate,
        b.title AS bookTitle, u.name AS studentName, u.email AS studentEmail
        FROM borrow_records br
        JOIN books b ON b.id = br.book_id
        JOIN users u ON u.id = br.student_id
        WHERE br.status = 'issued' AND br.due_date BETWEEN ? AND ? AND u.email <> ''
        ORDER BY br.due_date, br.id`).all(today, twoDaysFromNow.toISOString().slice(0, 10))
      database.prepare(`UPDATE borrow_records SET fine = CAST(julianday(?) - julianday(due_date) AS INTEGER) * ?
        WHERE status = 'issued' AND due_date < ?`).run(today, finePerOverdueDay, today)
      const overdueLoans = database.prepare(`SELECT br.id AS loanId, br.due_date AS dueDate, br.fine AS fineAmount,
        b.title AS bookTitle, u.name AS studentName, u.email AS studentEmail
        FROM borrow_records br
        JOIN books b ON b.id = br.book_id
        JOIN users u ON u.id = br.student_id
        WHERE br.status = 'issued' AND br.due_date < ? AND u.email <> ''
        ORDER BY br.due_date, br.id`).all(today)
      let sentReminders = 0

      for (const loan of dueSoonLoans) {
        const daysUntilDue = Math.round((Date.parse(`${loan.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
        const event = reminderEvents[daysUntilDue]
        if (!event) continue
        const key = `email_loan_due_${daysUntilDue}:${loan.loanId}:${loan.dueDate}`
        const sent = await sendReminder({
          loan,
          key,
          event,
          isStillEligible: () => database.prepare("SELECT id FROM borrow_records WHERE id = ? AND status = 'issued' AND due_date = ?").get(loan.loanId, loan.dueDate),
        })
        if (sent) sentReminders += 1
      }

      for (const loan of overdueLoans) {
        const key = `email_overdue_loan:${loan.loanId}:${today}`
        const sent = await sendReminder({
          loan,
          key,
          event: 'overdue-loan',
          fineAmount: loan.fineAmount ?? calculateOverdueFine(loan.dueDate, today),
          isStillEligible: () => database.prepare("SELECT id FROM borrow_records WHERE id = ? AND status = 'issued' AND due_date = ? AND due_date < ?").get(loan.loanId, loan.dueDate, today),
        })
        if (sent) sentReminders += 1
      }
      logger.info?.('LibraAI overdue reminder check completed.', {
        dueSoonLoans: dueSoonLoans.length,
        overdueLoans: overdueLoans.length,
        sentReminders,
        date: today,
      })
    } catch (error) {
      logger.error('LibraAI overdue reminder check failed.', { error: error.message ?? String(error) })
    } finally {
      running = false
    }
  }

  function start(intervalMs = defaultIntervalMs) {
    if (interval) return stop
    logger.info?.(`LibraAI overdue reminder scheduler started; checking every ${Math.round(intervalMs / 60000)} minute(s) using UTC dates.`)
    void checkNow()
    interval = setInterval(() => { void checkNow() }, intervalMs)
    interval.unref()
    return stop
  }

  function stop() {
    if (!interval) return
    clearInterval(interval)
    interval = undefined
  }

  return { checkNow, start, stop }
}

function startOverdueReminderScheduler(options) {
  const scheduler = createOverdueReminderScheduler(options)
  scheduler.start()
  return scheduler
}

export { createOverdueReminderScheduler, startOverdueReminderScheduler }
